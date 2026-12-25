import pg from 'pg';

const { Pool } = pg;

export type PostgresPoolClient = pg.PoolClient;
export type PostgresPool = pg.Pool;

export interface PostgresHealthStatus {
  configured: boolean;
  connected: boolean;
  database?: string;
  serverVersion?: string;
  sslEnabled: boolean;
  error?: string;
  latencyMs?: number;
}

let sharedPool: pg.Pool | null = null;
let sharedPoolKey = '';

export function sanitizePostgresError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'PostgreSQL connection error');
  return raw
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, 'postgresql://[REDACTED]')
    .replace(/(password|pwd|secret|token)=([^\s&;]+)/gi, '$1=[REDACTED]')
    .slice(0, 320);
}

export function getDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.DATABASE_URL || '').trim();
}

export function isPostgresConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(getDatabaseUrl(env));
}

export function shouldUsePostgresSsl(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean | { rejectUnauthorized: boolean } {
  const explicit = (env.PGSSLMODE || env.DATABASE_SSL || '').trim().toLowerCase();
  if (explicit === 'disable' || explicit === 'false' || explicit === '0') {
    return false;
  }
  if (explicit === 'verify-full' || explicit === 'verify-ca') {
    return { rejectUnauthorized: true };
  }
  if (explicit === 'require' || explicit === 'true' || explicit === '1') {
    return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
  }
  try {
    const parsed = new URL(databaseUrl);
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') return false;
    if (sslMode === 'verify-full' || sslMode === 'verify-ca') {
      return { rejectUnauthorized: true };
    }
    if (sslMode === 'require' || sslMode === 'prefer') {
      return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    // Non-local hosts (e.g. Neon, Supabase, Render) default to TLS
    return { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
  } catch {
    return false;
  }
}

export function buildPoolConfig(
  databaseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): pg.PoolConfig {
  const ssl = shouldUsePostgresSsl(databaseUrl, env);
  const maxConnections = Math.max(
    1,
    Math.min(30, Number.parseInt(env.PG_POOL_MAX || '8', 10) || 8),
  );
  const connectionTimeoutMillis = Math.max(
    1000,
    Math.min(30000, Number.parseInt(env.PG_CONNECT_TIMEOUT_MS || '10000', 10) || 10000),
  );
  const idleTimeoutMillis = Math.max(
    5000,
    Math.min(120000, Number.parseInt(env.PG_IDLE_TIMEOUT_MS || '30000', 10) || 30000),
  );

  return {
    connectionString: databaseUrl,
    ssl,
    max: maxConnections,
    connectionTimeoutMillis,
    idleTimeoutMillis,
    application_name: env.PG_APPLICATION_NAME || 'amu-sales-intelligence',
  };
}

export function createPostgresPool(
  env: NodeJS.ProcessEnv = process.env,
  explicitUrl?: string,
): pg.Pool {
  const databaseUrl = (explicitUrl ?? getDatabaseUrl(env)).trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured.');
  }
  const pool = new Pool(buildPoolConfig(databaseUrl, env));
  pool.on('error', (err) => {
    console.error('[AMU PostgreSQL] Idle client error:', sanitizePostgresError(err));
  });
  return pool;
}

export function getSharedPostgresPool(env: NodeJS.ProcessEnv = process.env): pg.Pool {
  const databaseUrl = getDatabaseUrl(env);
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured.');
  }
  const key = `${databaseUrl}|${env.PGSSLMODE || ''}|${env.DATABASE_SSL || ''}|${env.PG_POOL_MAX || ''}`;
  if (!sharedPool || sharedPoolKey !== key) {
    if (sharedPool) {
      void sharedPool.end().catch(() => {});
    }
    sharedPool = createPostgresPool(env, databaseUrl);
    sharedPoolKey = key;
  }
  return sharedPool;
}

export async function closeSharedPostgresPool(): Promise<void> {
  if (sharedPool) {
    const p = sharedPool;
    sharedPool = null;
    sharedPoolKey = '';
    await p.end();
  }
}

export function setSharedPostgresPoolForTests(pool: pg.Pool | null): void {
  sharedPool = pool;
  sharedPoolKey = pool ? '__test_override__' : '';
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error when connection is dropped
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function checkPostgresHealth(
  env: NodeJS.ProcessEnv = process.env,
  poolOverride?: pg.Pool,
): Promise<PostgresHealthStatus> {
  const databaseUrl = getDatabaseUrl(env);
  if (!poolOverride && !databaseUrl) {
    return {
      configured: false,
      connected: false,
      sslEnabled: false,
    };
  }
  const sslCfg = poolOverride ? false : shouldUsePostgresSsl(databaseUrl, env);
  const start = Date.now();
  try {
    const pool = poolOverride ?? getSharedPostgresPool(env);
    const result = await pool.query<{ db: string; ver: string }>(
      'SELECT current_database() AS db, version() AS ver',
    );
    const row = result.rows[0];
    return {
      configured: true,
      connected: true,
      database: row?.db,
      serverVersion: row?.ver?.split(' ').slice(0, 2).join(' '),
      sslEnabled: Boolean(sslCfg),
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      sslEnabled: Boolean(sslCfg),
      error: sanitizePostgresError(err),
      latencyMs: Date.now() - start,
    };
  }
}
