import type pg from 'pg';
import {
  EnterpriseRole,
  type AmuGroup,
  type AuditEventCategory,
  type AuditEventOutcome,
} from '../types/enterprise.ts';
import { cloneAmuGroup, getDefaultBuiltInAmuGroups } from './amuGroups.ts';
import {
  AuthBootstrapConflictError,
  AuthPersistenceUnavailableError,
  sanitizeAuditEvent,
  type AmuGroupRepository,
  type AuthDirectoryRepository,
  type AuthPersistenceBundle,
  type SecurityAuditRepository,
  type ServerAuthAuditEvent,
  type ServerUserAssignment,
} from './authRepository.ts';
import { sanitizePostgresError, withTransaction } from './db/postgresPool.ts';

interface UserRow {
  uid: string;
  email: string;
  display_name: string;
  role: string;
  group_ids: string[] | null;
  invited_pending: boolean;
  branch_id: string;
  allowed_branch_ids: string[] | null;
  department_selected?: boolean;
  active: boolean;
  provisioned: boolean;
  version: number;
  updated_at: Date | string;
  updated_by_uid: string | null;
  last_change_reason: string | null;
}

interface GroupRow {
  id: string;
  name: string;
  description: string;
  is_system_built_in: boolean;
  base_role: string;
  allowed_agents: string[];
  permissions: AmuGroup['permissions'];
  allow_all_branches: boolean;
  updated_at: Date | string;
  updated_by_uid: string | null;
}

interface AuditRow {
  id: string;
  timestamp: Date | string;
  actor_uid: string;
  actor_email: string;
  actor_role: string;
  target_uid: string | null;
  category: string;
  action: string;
  outcome: string;
  path: string;
  resource_id: string | null;
  branch_id: string | null;
  detail: string;
  metadata: Record<string, string | number | boolean> | null;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapUserRow(row: UserRow): ServerUserAssignment {
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    role: row.role as EnterpriseRole,
    ...(row.group_ids && row.group_ids.length > 0 ? { groupIds: [...row.group_ids] } : {}),
    ...(row.invited_pending ? { invitedPending: true } : {}),
    branchId: row.branch_id,
    ...(row.allowed_branch_ids && row.allowed_branch_ids.length > 0
      ? { allowedBranchIds: [...row.allowed_branch_ids] }
      : {}),
    ...(row.department_selected ? { departmentSelected: true } : {}),
    active: Boolean(row.active),
    provisioned: Boolean(row.provisioned),
    version: Number(row.version) || 1,
    updatedAt: toIso(row.updated_at),
    ...(row.updated_by_uid ? { updatedByUid: row.updated_by_uid } : {}),
    ...(row.last_change_reason ? { lastChangeReason: row.last_change_reason } : {}),
  };
}

function mapGroupRow(row: GroupRow): AmuGroup {
  return cloneAmuGroup({
    id: row.id,
    name: row.name,
    description: row.description || '',
    isSystemBuiltIn: Boolean(row.is_system_built_in),
    baseRole: row.base_role as EnterpriseRole,
    allowedAgents: Array.isArray(row.allowed_agents)
      ? (row.allowed_agents as AmuGroup['allowedAgents'])
      : [],
    permissions: row.permissions,
    allowAllBranches: Boolean(row.allow_all_branches),
    updatedAt: toIso(row.updated_at),
    ...(row.updated_by_uid ? { updatedByUid: row.updated_by_uid } : {}),
  });
}

function mapAuditRow(row: AuditRow): ServerAuthAuditEvent {
  return {
    id: row.id,
    timestamp: toIso(row.timestamp),
    actorUid: row.actor_uid,
    actorEmail: row.actor_email,
    actorRole: row.actor_role as ServerAuthAuditEvent['actorRole'],
    ...(row.target_uid ? { targetUid: row.target_uid } : {}),
    category: row.category as AuditEventCategory,
    action: row.action,
    outcome: row.outcome as AuditEventOutcome,
    path: row.path,
    ...(row.resource_id ? { resourceId: row.resource_id } : {}),
    ...(row.branch_id ? { branchId: row.branch_id } : {}),
    detail: row.detail,
    ...(row.metadata ? { metadata: row.metadata } : {}),
  };
}

function wrapDbError(context: string, err: unknown): never {
  if (err instanceof AuthBootstrapConflictError || err instanceof AuthPersistenceUnavailableError) {
    throw err;
  }
  throw new AuthPersistenceUnavailableError(`${context}: ${sanitizePostgresError(err)}`);
}

async function syncBranchAssignments(
  client: pg.PoolClient,
  record: ServerUserAssignment,
): Promise<void> {
  const branchIds = Array.from(
    new Set([record.branchId, ...(record.allowedBranchIds ?? [])].filter(Boolean)),
  );
  const validRes = await client.query<{ id: string }>(
    'SELECT id FROM branches WHERE id = ANY($1::text[])',
    [branchIds],
  );
  const validIds = validRes.rows.map((r) => r.id);
  await client.query('DELETE FROM amu_branch_assignments WHERE user_uid = $1', [record.uid]);
  for (const branchId of validIds) {
    await client.query(
      `INSERT INTO amu_branch_assignments (user_uid, branch_id, is_primary, assigned_by_uid)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_uid, branch_id) DO UPDATE
       SET is_primary = EXCLUDED.is_primary,
           assigned_by_uid = EXCLUDED.assigned_by_uid,
           assigned_at = NOW()`,
      [record.uid, branchId, branchId === record.branchId, record.updatedByUid ?? null],
    );
  }
}

async function upsertUserRow(
  client: pg.PoolClient,
  record: ServerUserAssignment,
  nextVersion: number,
): Promise<ServerUserAssignment> {
  const res = await client.query<UserRow>(
    `INSERT INTO amu_user_assignments (
       uid, email, display_name, role, group_ids, invited_pending,
       branch_id, allowed_branch_ids, department_selected, active, provisioned, version,
       updated_at, updated_by_uid, last_change_reason
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (uid) DO UPDATE SET
       email = EXCLUDED.email,
       display_name = EXCLUDED.display_name,
       role = EXCLUDED.role,
       group_ids = EXCLUDED.group_ids,
       invited_pending = EXCLUDED.invited_pending,
       branch_id = EXCLUDED.branch_id,
       allowed_branch_ids = EXCLUDED.allowed_branch_ids,
       department_selected = EXCLUDED.department_selected,
       active = EXCLUDED.active,
       provisioned = EXCLUDED.provisioned,
       version = EXCLUDED.version,
       updated_at = EXCLUDED.updated_at,
       updated_by_uid = EXCLUDED.updated_by_uid,
       last_change_reason = EXCLUDED.last_change_reason
     RETURNING *`,
    [
      record.uid,
      record.email.trim().toLowerCase(),
      record.displayName,
      record.role,
      record.groupIds ?? null,
      Boolean(record.invitedPending),
      record.branchId,
      record.allowedBranchIds ?? null,
      Boolean(record.departmentSelected),
      Boolean(record.active),
      record.provisioned ?? true,
      nextVersion,
      record.updatedAt || new Date().toISOString(),
      record.updatedByUid ?? null,
      record.lastChangeReason ?? null,
    ],
  );
  const mapped = mapUserRow(res.rows[0]);
  await syncBranchAssignments(client, mapped);
  return mapped;
}

/**
 * PostgreSQL implementation of AuthPersistenceBundle.
 * Preserves Firebase Auth as identity provider while persisting AMU identity
 * mappings, groups, branch assignments, invitations, and append-only audits.
 */
export class PostgresAuthPersistence implements AuthPersistenceBundle {
  readonly backend = 'postgres' as const;
  readonly durable = true;
  private readonly pool: pg.Pool;
  private defaultGroupsSeeded = false;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  private async ensureDefaultGroups(): Promise<void> {
    if (this.defaultGroupsSeeded) return;
    const defaults = getDefaultBuiltInAmuGroups();
    for (const group of defaults) {
      await this.pool.query(
        `INSERT INTO amu_groups (
           id, name, description, is_system_built_in, base_role,
           allowed_agents, permissions, allow_all_branches, updated_at, updated_by_uid
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (id) DO NOTHING`,
        [
          group.id,
          group.name,
          group.description,
          group.isSystemBuiltIn,
          group.baseRole,
          group.allowedAgents,
          JSON.stringify(group.permissions),
          Boolean(group.allowAllBranches),
          group.updatedAt || new Date().toISOString(),
          group.updatedByUid ?? null,
        ],
      );
    }
    this.defaultGroupsSeeded = true;
  }

  readonly users: AuthDirectoryRepository = {
    getUserByUid: async (uid) => {
      try {
        const res = await this.pool.query<UserRow>(
          'SELECT * FROM amu_user_assignments WHERE uid = $1',
          [uid],
        );
        return res.rows[0] ? mapUserRow(res.rows[0]) : null;
      } catch (err) {
        wrapDbError('Failed to read user assignment', err);
      }
    },

    getUserByEmail: async (email) => {
      try {
        const res = await this.pool.query<UserRow>(
          'SELECT * FROM amu_user_assignments WHERE LOWER(email) = LOWER($1) LIMIT 1',
          [email.trim()],
        );
        return res.rows[0] ? mapUserRow(res.rows[0]) : null;
      } catch (err) {
        wrapDbError('Failed to lookup user by email', err);
      }
    },

    deleteUserByUid: async (uid) => {
      try {
        await this.pool.query('DELETE FROM amu_user_assignments WHERE uid = $1', [uid]);
      } catch (err) {
        wrapDbError('Failed to delete user assignment', err);
      }
    },

    listUsers: async (limit = 200) => {
      try {
        const maxRows = Math.max(1, Math.min(500, limit));
        const res = await this.pool.query<UserRow>(
          'SELECT * FROM amu_user_assignments ORDER BY email ASC LIMIT $1',
          [maxRows],
        );
        return res.rows.map(mapUserRow);
      } catch (err) {
        wrapDbError('Failed to list users', err);
      }
    },

    saveUserAssignment: async (record) => {
      try {
        await withTransaction(this.pool, async (client) => {
          const prevRes = await client.query<{ version: number }>(
            'SELECT version FROM amu_user_assignments WHERE uid = $1 FOR UPDATE',
            [record.uid],
          );
          const nextVersion = (prevRes.rows[0]?.version ?? 0) + 1;
          await upsertUserRow(client, record, nextVersion);
        });
      } catch (err) {
        wrapDbError('Failed to save user assignment', err);
      }
    },

    updateUserAssignment: async (uid, mutator) => {
      try {
        return await withTransaction(this.pool, async (client) => {
          const prevRes = await client.query<UserRow>(
            'SELECT * FROM amu_user_assignments WHERE uid = $1 FOR UPDATE',
            [uid],
          );
          const previous = prevRes.rows[0] ? mapUserRow(prevRes.rows[0]) : null;
          const next = mutator(previous);
          const nextVersion = (previous?.version ?? 0) + 1;
          const current = await upsertUserRow(client, next, nextVersion);
          return { previous, current };
        });
      } catch (err) {
        wrapDbError('Failed to update user assignment', err);
      }
    },

    bootstrapFirstAdmin: async (uid, builder) => {
      try {
        return await withTransaction(this.pool, async (client) => {
          const lockRes = await client.query<{ bootstrap_locked: boolean }>(
            'SELECT bootstrap_locked FROM amu_auth_bootstrap_state WHERE id = 1 FOR UPDATE',
          );
          const adminCheck = await client.query<{ cnt: string }>(
            'SELECT COUNT(*)::text AS cnt FROM amu_user_assignments WHERE role = $1 AND active = TRUE',
            [EnterpriseRole.SYSTEM_ADMIN],
          );
          const hasAdmin =
            Boolean(lockRes.rows[0]?.bootstrap_locked) || Number(adminCheck.rows[0]?.cnt ?? 0) > 0;
          if (hasAdmin) {
            throw new AuthBootstrapConflictError(
              'Conflict: System Administrator already initialized. Bootstrap endpoint is locked.',
            );
          }
          const prevRes = await client.query<UserRow>(
            'SELECT * FROM amu_user_assignments WHERE uid = $1 FOR UPDATE',
            [uid],
          );
          const previous = prevRes.rows[0] ? mapUserRow(prevRes.rows[0]) : null;
          const next = builder(previous);
          const saved = await upsertUserRow(client, next, (previous?.version ?? 0) + 1);
          await client.query(
            `INSERT INTO amu_auth_bootstrap_state (id, bootstrap_locked, locked_at, locked_by_uid)
             VALUES (1, TRUE, NOW(), $1)
             ON CONFLICT (id) DO UPDATE SET
               bootstrap_locked = TRUE,
               locked_at = NOW(),
               locked_by_uid = EXCLUDED.locked_by_uid`,
            [saved.uid],
          );
          return saved;
        });
      } catch (err) {
        wrapDbError('Failed to bootstrap first System Administrator', err);
      }
    },

    hasSystemAdmin: async () => {
      try {
        const res = await this.pool.query<{ has_admin: boolean }>(
          `SELECT (
             EXISTS (SELECT 1 FROM amu_auth_bootstrap_state WHERE id = 1 AND bootstrap_locked = TRUE)
             OR EXISTS (SELECT 1 FROM amu_user_assignments WHERE role = $1 AND active = TRUE)
           ) AS has_admin`,
          [EnterpriseRole.SYSTEM_ADMIN],
        );
        return Boolean(res.rows[0]?.has_admin);
      } catch (err) {
        wrapDbError('Failed to check System Administrator existence', err);
      }
    },
  };

  readonly groups: AmuGroupRepository = {
    listGroups: async () => {
      try {
        await this.ensureDefaultGroups();
        const res = await this.pool.query<GroupRow>(
          'SELECT * FROM amu_groups ORDER BY is_system_built_in DESC, name ASC',
        );
        return res.rows.map(mapGroupRow);
      } catch (err) {
        wrapDbError('Failed to list access groups', err);
      }
    },

    getGroupById: async (id) => {
      try {
        await this.ensureDefaultGroups();
        const res = await this.pool.query<GroupRow>('SELECT * FROM amu_groups WHERE id = $1', [id]);
        return res.rows[0] ? mapGroupRow(res.rows[0]) : null;
      } catch (err) {
        wrapDbError('Failed to load access group', err);
      }
    },

    saveGroup: async (group) => {
      try {
        await this.ensureDefaultGroups();
        const res = await this.pool.query<GroupRow>(
          `INSERT INTO amu_groups (
             id, name, description, is_system_built_in, base_role,
             allowed_agents, permissions, allow_all_branches, updated_at, updated_by_uid
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             base_role = EXCLUDED.base_role,
             allowed_agents = EXCLUDED.allowed_agents,
             permissions = EXCLUDED.permissions,
             allow_all_branches = EXCLUDED.allow_all_branches,
             updated_at = EXCLUDED.updated_at,
             updated_by_uid = EXCLUDED.updated_by_uid
           RETURNING *`,
          [
            group.id,
            group.name,
            group.description,
            Boolean(group.isSystemBuiltIn),
            group.baseRole,
            group.allowedAgents,
            JSON.stringify(group.permissions),
            Boolean(group.allowAllBranches),
            group.updatedAt || new Date().toISOString(),
            group.updatedByUid ?? null,
          ],
        );
        return mapGroupRow(res.rows[0]);
      } catch (err) {
        wrapDbError('Failed to save access group', err);
      }
    },
  };

  readonly audits: SecurityAuditRepository = {
    appendEvent: async (event) => {
      try {
        const clean = sanitizeAuditEvent(event);
        await this.pool.query(
          `INSERT INTO amu_security_audit (
             id, timestamp, actor_uid, actor_email, actor_role, target_uid,
             category, action, outcome, path, resource_id, branch_id, detail, metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
          [
            clean.id,
            clean.timestamp || new Date().toISOString(),
            clean.actorUid,
            clean.actorEmail,
            clean.actorRole,
            clean.targetUid ?? null,
            clean.category,
            clean.action,
            clean.outcome,
            clean.path,
            clean.resourceId ?? null,
            clean.branchId ?? null,
            clean.detail,
            clean.metadata ? JSON.stringify(clean.metadata) : null,
          ],
        );
      } catch (err) {
        wrapDbError('Failed to append security audit event', err);
      }
    },

    queryEvents: async (options = {}) => {
      try {
        const maxRows = Math.max(1, Math.min(500, options.limit ?? 150));
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (options.actorUid) {
          params.push(options.actorUid);
          conditions.push(`actor_uid = $${params.length}`);
        }
        if (options.targetUid) {
          params.push(options.targetUid);
          conditions.push(`target_uid = $${params.length}`);
        }
        if (options.category) {
          params.push(options.category);
          conditions.push(`category = $${params.length}`);
        }
        if (options.branchId) {
          params.push(options.branchId);
          conditions.push(`branch_id = $${params.length}`);
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        params.push(maxRows);
        const res = await this.pool.query<AuditRow>(
          `SELECT * FROM amu_security_audit ${whereClause} ORDER BY timestamp DESC LIMIT $${params.length}`,
          params,
        );
        return res.rows.map(mapAuditRow);
      } catch (err) {
        wrapDbError('Failed to query security audit events', err);
      }
    },
  };
}
