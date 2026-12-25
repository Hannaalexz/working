import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import {
  closeSharedPostgresPool,
  createPostgresPool,
  getDatabaseUrl,
  sanitizePostgresError,
  withTransaction,
} from './postgresPool.ts';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
  total: number;
  hardenedAppRole: boolean;
  usedMigrationUrl: boolean;
}

export async function runMigrations(
  pool: pg.Pool,
  migrationsDir: string = path.resolve(process.cwd(), 'db', 'migrations'),
  options: { hardenAppRole?: boolean; usedMigrationUrl?: boolean } = {},
): Promise<MigrationResult> {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found: ${migrationsDir}`);
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  // First check if schema_migrations already exists using SELECT only, so a
  // least-privilege runtime role can verify "up to date" without needing DDL.
  const alreadyApplied = new Set<string>();
  const existsRes = await pool.query<{ tbl: string | null }>(
    "SELECT to_regclass('public.schema_migrations')::text AS tbl",
  );
  const hasMigrationsTable = Boolean(existsRes.rows[0]?.tbl);

  if (hasMigrationsTable) {
    const existingRes = await pool.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations ORDER BY filename ASC',
    );
    for (const row of existingRes.rows) {
      alreadyApplied.add(row.filename);
    }
  }

  const pending = files.filter((f) => !alreadyApplied.has(f));
  if (hasMigrationsTable && pending.length === 0) {
    return {
      applied: [],
      skipped: files,
      total: files.length,
      hardenedAppRole: false,
      usedMigrationUrl: Boolean(options.usedMigrationUrl),
    };
  }

  if (!hasMigrationsTable) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename    TEXT PRIMARY KEY,
        applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  const applied: string[] = [];
  const skipped = files.filter((f) => alreadyApplied.has(f));

  for (const filename of pending) {
    const fullPath = path.join(migrationsDir, filename);
    const sql = fs.readFileSync(fullPath, 'utf8');
    await withTransaction(pool, async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        [filename],
      );
    });
    applied.push(filename);
  }

  // Apply least-privilege hardening for amu_app when running as migration owner
  let hardenedAppRole = false;
  if (options.hardenAppRole !== false) {
    const hardenPath = path.resolve(migrationsDir, '..', 'harden_app_role.sql');
    if (fs.existsSync(hardenPath)) {
      const roleCheck = await pool.query<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'amu_app') AS exists",
      );
      if (roleCheck.rows[0]?.exists) {
        try {
          const hardenSql = fs.readFileSync(hardenPath, 'utf8');
          await pool.query(hardenSql);
          hardenedAppRole = true;
        } catch (err) {
          console.warn(
            '[AMU Migrate] Skipped harden_app_role.sql (current role may lack GRANT/REVOKE ownership):',
            sanitizePostgresError(err),
          );
        }
      }
    }
  }

  return {
    applied,
    skipped,
    total: files.length,
    hardenedAppRole,
    usedMigrationUrl: Boolean(options.usedMigrationUrl),
  };
}

async function runCli(): Promise<void> {
  const explicitMigrationUrl = (process.env.DATABASE_MIGRATION_URL || '').trim();
  const runtimeUrl = getDatabaseUrl();
  const migrationUrl = explicitMigrationUrl || runtimeUrl;
  const usedMigrationUrl = Boolean(explicitMigrationUrl);

  if (!migrationUrl) {
    console.error('[AMU Migrate] DATABASE_MIGRATION_URL (or DATABASE_URL) is not set.');
    process.exit(1);
  }

  const pool = createPostgresPool(process.env, migrationUrl);
  try {
    const result = await runMigrations(pool, undefined, {
      hardenAppRole: true,
      usedMigrationUrl,
    });
    console.log(
      `[AMU Migrate] Complete: applied=${result.applied.length}, skipped=${result.skipped.length}, total=${result.total}, usedMigrationUrl=${result.usedMigrationUrl}, hardenedAppRole=${result.hardenedAppRole}.`,
    );
    if (result.applied.length > 0) {
      console.log(`[AMU Migrate] Applied: ${result.applied.join(', ')}`);
    }
  } catch (err) {
    const clean = sanitizePostgresError(err);
    if (!usedMigrationUrl && /permission denied/i.test(clean)) {
      console.error(
        `[AMU Migrate] Failed due to insufficient DDL privileges on DATABASE_URL. Configure DATABASE_MIGRATION_URL using the 'amu_migrator' role. Details: ${clean}`,
      );
    } else {
      console.error('[AMU Migrate] Failed:', clean);
    }
    process.exitCode = 1;
  } finally {
    await pool.end();
    await closeSharedPostgresPool();
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  void runCli();
}
