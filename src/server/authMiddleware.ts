import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import {
  ALL_AGENT_KEYS,
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AgentKey,
  type AmuGroup,
  type AuditEventCategory,
  type AuditEventOutcome,
  type AuthContext,
  type RolePermissions,
} from '../types/enterprise.ts';
import {
  BUILT_IN_AMU_GROUP_IDS,
  getDefaultBuiltInAmuGroups,
  normalizeAndValidateAmuGroup,
  resolveEffectiveAccessFromGroups,
  resolvePrimaryRoleForGroups,
} from './amuGroups.ts';
import {
  AuthBootstrapConflictError,
  AuthPersistenceUnavailableError,
  createDefaultAuthPersistenceBundle,
  InMemoryAuthPersistence,
  type AuthPersistenceBundle,
  type AuthStoreBackendKind,
  type ServerAuthAuditEvent,
  type ServerUserAssignment,
} from './authPersistence.ts';

import {
  DEFAULT_DEPARTMENT_ID,
  normalizeDepartmentId,
} from '../lib/departments.ts';
import {
  getConfiguredDepartmentLabel,
  isValidConfiguredDepartmentId,
} from './departmentDirectory.ts';
import {
  isEmailSessionToken,
  verifyEmailSessionToken,
} from './emailAuth.ts';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);

// Test fixture constant only; never acts as a hardcoded personal admin in production runtime.
export const BOOTSTRAP_ADMIN_EMAIL = 'bootstrap-admin@amu.test';
const DEFAULT_BRANCH_ID = DEFAULT_DEPARTMENT_ID;
const ENTERPRISE_WIDE_BRANCH_ROLES = new Set<EnterpriseRole>([
  EnterpriseRole.SYSTEM_ADMIN,
  EnterpriseRole.EXECUTIVE,
]);

export type { ServerAuthAuditEvent, ServerUserAssignment };
export { AuthPersistenceUnavailableError };

export interface VerifiedTokenClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export type TokenVerifier = (token: string) => Promise<VerifiedTokenClaims>;

export interface AuthRequest extends Request {
  user?: VerifiedTokenClaims;
  authContext?: AuthContext;
}

export class AuthActionError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'AuthActionError';
    this.statusCode = statusCode;
  }
}

let activePersistence: AuthPersistenceBundle = createDefaultAuthPersistenceBundle(
  adminApp,
  firebaseConfig.firestoreDatabaseId,
  process.env,
);
const testBootstrapAdminEmails = new Set<string>();

export function setServerAuthPersistenceForTests(bundle: AuthPersistenceBundle): void {
  activePersistence = bundle;
}

export function resetServerAuthPersistenceFromEnv(env: NodeJS.ProcessEnv = process.env): void {
  testBootstrapAdminEmails.clear();
  activePersistence = createDefaultAuthPersistenceBundle(
    adminApp,
    firebaseConfig.firestoreDatabaseId,
    env,
  );
}

export function getAuthPersistenceStatus(): {
  backend: AuthStoreBackendKind;
  durable: boolean;
  readinessError?: string;
} {
  return {
    backend: activePersistence.backend,
    durable: activePersistence.durable,
    ...(activePersistence.readinessError ? { readinessError: activePersistence.readinessError } : {}),
  };
}

function parseCsvEnvSet(raw: string | undefined, lowercase = true): Set<string> {
  if (!raw || !raw.trim()) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => (lowercase ? s.trim().toLowerCase() : s.trim()))
      .filter(Boolean),
  );
}

function isConfiguredBootstrapAdmin(
  uid: string,
  email: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const cleanEmail = email.trim().toLowerCase();
  if (testBootstrapAdminEmails.has(cleanEmail)) {
    return true;
  }
  const envEmails = parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_EMAILS, true);
  if (envEmails.has(cleanEmail)) {
    return true;
  }
  const envUids = parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_UIDS, false);
  return envUids.has(uid.trim());
}

function makeAuditId(): string {
  return `auth_aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

function buildAuditEvent(input: {
  actorUid: string;
  actorEmail: string;
  actorRole: EnterpriseRole | 'Unauthenticated' | 'System';
  targetUid?: string;
  category: AuditEventCategory;
  action: string;
  outcome: AuditEventOutcome;
  path: string;
  resourceId?: string;
  branchId?: string;
  detail: string;
  metadata?: Record<string, string | number | boolean>;
}): ServerAuthAuditEvent {
  return {
    id: makeAuditId(),
    timestamp: new Date().toISOString(),
    ...input,
  };
}

export function isExplicitProvisioningRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const explicitFlag = (env.AMU_REQUIRE_EXPLICIT_PROVISIONING || '').trim().toLowerCase();
  if (explicitFlag === 'true') return true;
  if (explicitFlag === 'false') return false;
  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const isLiveOdoo = (env.AMU_DATA_SOURCE_MODE || '').trim().toLowerCase() === 'odoo-readonly';
  return isProd || isLiveOdoo;
}

async function recordAuditAsync(
  input: Parameters<typeof buildAuditEvent>[0],
): Promise<void> {
  const ev = buildAuditEvent(input);
  try {
    await activePersistence.audits.appendEvent(ev);
  } catch (err) {
    console.error('Failed to persist security audit event:', err);
  }
}

export const recordSecurityAuditEvent = recordAuditAsync;

async function recordMandatoryAuditAsync(
  input: Parameters<typeof buildAuditEvent>[0],
): Promise<void> {
  const ev = buildAuditEvent(input);
  try {
    await activePersistence.audits.appendEvent(ev);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Mandatory security audit persistence failed.';
    throw new AuthPersistenceUnavailableError(
      `Security audit log failure (operation aborted to preserve audit integrity): ${msg}`,
    );
  }
}

function recordAuditSync(input: Parameters<typeof buildAuditEvent>[0]): void {
  const ev = buildAuditEvent(input);
  if (activePersistence.syncAudits) {
    activePersistence.syncAudits.appendEvent(ev);
  } else {
    void activePersistence.audits.appendEvent(ev).catch((err) => {
      console.error('Failed to persist security audit event:', err);
    });
  }
}

export function getServerAuthAuditEvents(): ServerAuthAuditEvent[] {
  if (activePersistence.syncAudits) {
    return [...activePersistence.syncAudits.queryEvents()];
  }
  return [];
}

export async function queryServerAuthAuditEvents(options: {
  limit?: number;
  authContext: AuthContext;
}): Promise<ServerAuthAuditEvent[]> {
  const maxRows = Math.max(1, Math.min(200, options.limit ?? 150));
  const rawEvents = await activePersistence.audits.queryEvents({ limit: maxRows * 2 });
  return filterAuditEventsForViewer(rawEvents, options.authContext).slice(0, maxRows);
}

export function filterAuditEventsForViewer(
  events: ServerAuthAuditEvent[],
  authContext: AuthContext,
): ServerAuthAuditEvent[] {
  if (!authContext.permissions.viewAuditLogs) {
    return [];
  }
  // Technical AMU administrators (with manageUsersAndIntegrations + viewAuditLogs) can view full platform security audit log
  // without holding multi-branch operational business access (`allowAllBranches`).
  if (authContext.permissions.manageUsersAndIntegrations && authContext.permissions.viewAuditLogs) {
    return events;
  }
  // Branch-scoped audit viewers (e.g. Finance Officer, Read-Only Auditor) cannot view ADMIN privilege-change events or other branches' security events
  const allowed = new Set(authContext.allowedBranchIds);
  return events.filter((ev) => {
    if (ev.category === 'ADMIN') return false;
    if (ev.actorUid === authContext.uid) return true;
    if (ev.branchId && allowed.has(ev.branchId)) return true;
    return false;
  });
}

export function getServerUserDirectory(): ServerUserAssignment[] {
  if (activePersistence.syncUsers) {
    return activePersistence.syncUsers.listUsers();
  }
  return [];
}

export async function listServerUserDirectoryAsync(limit = 200): Promise<ServerUserAssignment[]> {
  return activePersistence.users.listUsers(limit);
}

function validateAndBuildAssignment(
  input: {
    uid: string;
    email: string;
    displayName?: string;
    role: EnterpriseRole;
    groupIds?: string[];
    invitedPending?: boolean;
    branchId?: string;
    allowedBranchIds?: string[];
    active?: boolean;
    actorUid: string;
    reason?: string;
  },
  existing: ServerUserAssignment | null,
  env: NodeJS.ProcessEnv = process.env,
): ServerUserAssignment {
  const cleanUid = input.uid.trim();
  const cleanActorUid = input.actorUid.trim();
  const normalizedEmail = input.email.trim().toLowerCase();

  if (!cleanUid || !normalizedEmail) {
    throw new AuthActionError('Both uid and email are required for server role assignment.', 400);
  }
  if (cleanUid === cleanActorUid) {
    throw new AuthActionError(
      'Users cannot promote themselves, change their own role, expand their own branch access, or deactivate themselves.',
      403,
    );
  }
  if (!Object.values(EnterpriseRole).includes(input.role)) {
    throw new AuthActionError(`Invalid enterprise role: ${String(input.role)}`, 400);
  }

  const targetIsBootstrapAdmin = isConfiguredBootstrapAdmin(cleanUid, normalizedEmail, env);
  if (targetIsBootstrapAdmin && input.role !== EnterpriseRole.SYSTEM_ADMIN) {
    throw new AuthActionError('Configured bootstrap System Administrator role cannot be downgraded.', 403);
  }
  if (targetIsBootstrapAdmin && input.active === false) {
    throw new AuthActionError('Configured bootstrap System Administrator cannot be deactivated.', 403);
  }

  const resolvedBranchId = (input.branchId ?? existing?.branchId ?? DEFAULT_BRANCH_ID).trim();
  if (!resolvedBranchId) {
    throw new AuthActionError('branchId cannot be empty.', 400);
  }
  const explicitBranches = input.allowedBranchIds ?? existing?.allowedBranchIds;
  const normalizedAllowedBranches = explicitBranches
    ? Array.from(new Set([resolvedBranchId, ...explicitBranches.map((b) => b.trim()).filter(Boolean)]))
    : undefined;

  const cleanGroupIds = input.groupIds
    ? Array.from(new Set(input.groupIds.map((g) => g.trim()).filter(Boolean)))
    : undefined;

  return {
    uid: cleanUid,
    email: normalizedEmail,
    displayName: (
      input.displayName ??
      existing?.displayName ??
      normalizedEmail.split('@')[0]
    ).trim(),
    role: input.role,
    ...(cleanGroupIds && cleanGroupIds.length > 0 ? { groupIds: cleanGroupIds } : {}),
    ...(input.invitedPending !== undefined
      ? input.invitedPending
        ? { invitedPending: true }
        : {}
      : existing?.invitedPending
        ? { invitedPending: true }
        : {}),
    branchId: resolvedBranchId,
    ...(normalizedAllowedBranches ? { allowedBranchIds: normalizedAllowedBranches } : {}),
    departmentSelected: true,
    active: input.active ?? existing?.active ?? true,
    provisioned: true,
    updatedAt: new Date().toISOString(),
    updatedByUid: cleanActorUid,
    ...(input.reason?.trim() ? { lastChangeReason: input.reason.trim().slice(0, 240) } : {}),
  };
}

export async function listServerAmuGroupsAsync(): Promise<AmuGroup[]> {
  if (activePersistence.groups) {
    return activePersistence.groups.listGroups();
  }
  return getDefaultBuiltInAmuGroups();
}

export async function saveServerAmuGroupAsync(input: {
  id?: string;
  name: unknown;
  description: unknown;
  baseRole: unknown;
  allowedAgents: unknown;
  permissions: unknown;
  allowAllBranches?: unknown;
  actorUid: string;
  actorEmail: string;
  reason?: string;
}): Promise<AmuGroup> {
  if (!activePersistence.groups) {
    throw new AuthPersistenceUnavailableError(
      'Group persistence repository is unavailable on the current persistence backend.',
    );
  }
  const existing = input.id ? await activePersistence.groups.getGroupById(input.id.trim()) : null;
  if (input.id && !existing) {
    throw new AuthActionError(`access group '${input.id}' not found.`, 404);
  }
  let normalized: AmuGroup;
  try {
    normalized = normalizeAndValidateAmuGroup({
      ...input,
      existing,
    });
  } catch (err) {
    throw new AuthActionError(err instanceof Error ? err.message : 'Invalid access group payload.', 400);
  }
  if (!existing) {
    const duplicate = await activePersistence.groups.getGroupById(normalized.id);
    if (duplicate) {
      throw new AuthActionError(`access group '${normalized.name}' already exists.`, 409);
    }
  }
  if (
    existing?.id === BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN &&
    !normalized.permissions.manageUsersAndIntegrations
  ) {
    throw new AuthActionError(
      'AMU Administrator built-in group must retain user and integration administration capability.',
      400,
    );
  }

  const saved = await activePersistence.groups.saveGroup(normalized);
  await recordMandatoryAuditAsync({
    actorUid: input.actorUid,
    actorEmail: input.actorEmail,
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    category: 'ADMIN',
    action: existing ? 'GROUP_UPDATED' : 'GROUP_CREATED',
    outcome: 'SUCCESS',
    path: existing ? `/api/admin/groups/${saved.id}` : '/api/admin/groups',
    resourceId: saved.id,
    detail: `${existing ? 'Updated' : 'Created'} access group '${saved.name}' (agents=[${saved.allowedAgents.join(',')}])${input.reason ? `; reason: ${input.reason}` : ''}`,
    metadata: {
      groupId: saved.id,
      groupName: saved.name,
      agents: saved.allowedAgents.join(',') || 'none',
    },
  });
  return saved;
}

export function setServerUserAssignment(input: {
  uid: string;
  email: string;
  displayName?: string;
  role: EnterpriseRole;
  branchId?: string;
  allowedBranchIds?: string[];
  active?: boolean;
  actorUid: string;
  reason?: string;
}): ServerUserAssignment {
  if (!activePersistence.syncUsers) {
    throw new AuthPersistenceUnavailableError(
      'Synchronous user assignment is unavailable on async persistence backend; use setServerUserAssignmentAsync.',
    );
  }

  const existing = activePersistence.syncUsers.getUserByUid(input.uid.trim());
  let record: ServerUserAssignment;
  try {
    record = validateAndBuildAssignment(input, existing);
  } catch (err) {
    if (input.uid.trim() === input.actorUid.trim()) {
      recordAuditSync({
        actorUid: input.actorUid,
        actorEmail: input.email,
        actorRole: existing?.role ?? 'System',
        targetUid: input.uid,
        category: 'ADMIN',
        action: 'SELF_MODIFICATION_DENIED',
        outcome: 'DENIED',
        path: `/api/admin/users/${input.uid}/assignment`,
        resourceId: input.uid,
        branchId: existing?.branchId,
        detail: 'Blocked self-modification attempt on server role/branch/active assignment.',
      });
    }
    throw err;
  }

  activePersistence.syncUsers.saveUserAssignment(record);

  const prevRole = existing?.role ?? 'Unprovisioned';
  const prevBranch = existing?.branchId ?? 'None';
  const prevActive = existing ? String(existing.active) : 'None';
  const reasonText = input.reason?.trim() || 'Administrative assignment';

  recordAuditSync({
    actorUid: input.actorUid,
    actorEmail: 'system-admin',
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    targetUid: record.uid,
    category: 'ADMIN',
    action:
      existing && existing.active !== record.active
        ? 'ACCOUNT_STATUS_CHANGED'
        : 'ROLE_ASSIGNED',
    outcome: 'SUCCESS',
    path: `/api/admin/users/${record.uid}/assignment`,
    resourceId: record.uid,
    branchId: record.branchId,
    detail: `Role ${prevRole} -> ${record.role}; branch ${prevBranch} -> ${record.branchId}; active ${prevActive} -> ${record.active}; reason: ${reasonText}`,
    metadata: {
      previousRole: prevRole,
      newRole: record.role,
      previousBranchId: prevBranch,
      newBranchId: record.branchId,
      previousActive: prevActive,
      newActive: String(record.active),
      reason: reasonText.slice(0, 120),
    },
  });

  return { ...record };
}

export async function setServerUserAssignmentAsync(input: {
  uid: string;
  email: string;
  displayName?: string;
  role?: EnterpriseRole;
  groupIds?: string[];
  branchId?: string;
  allowedBranchIds?: string[];
  active?: boolean;
  actorUid: string;
  actorEmail?: string;
  reason?: string;
}): Promise<ServerUserAssignment> {
  const cleanUid = input.uid.trim();
  let resolvedRole = input.role;
  let validatedGroupIds: string[] | undefined = undefined;
  if (input.groupIds !== undefined) {
    if (!Array.isArray(input.groupIds) || input.groupIds.length === 0) {
      throw new AuthActionError('Select at least one access group when assigning groups.', 400);
    }
    const allGroups = await listServerAmuGroupsAsync();
    const byId = new Map(allGroups.map((g) => [g.id, g]));
    const matchedGroups: AmuGroup[] = [];
    for (const rawId of input.groupIds) {
      const gid = String(rawId || '').trim();
      const found = byId.get(gid);
      if (!found) {
        throw new AuthActionError(`Unknown access group '${gid}'.`, 400);
      }
      if (!matchedGroups.some((g) => g.id === found.id)) {
        matchedGroups.push(found);
      }
    }
    validatedGroupIds = matchedGroups.map((g) => g.id);
    resolvedRole = resolvePrimaryRoleForGroups(matchedGroups, resolvedRole ?? EnterpriseRole.AUDITOR);
  }
  if (!resolvedRole) {
    throw new AuthActionError('Either groupIds or role is required.', 400);
  }

  let previousRecord: ServerUserAssignment | null = null;
  let updatedRecord: ServerUserAssignment;

  try {
    const txResult = await activePersistence.users.updateUserAssignment(cleanUid, (existing) => {
      previousRecord = existing;
      return validateAndBuildAssignment(
        {
          ...input,
          role: resolvedRole!,
          groupIds: validatedGroupIds,
        },
        existing,
      );
    });
    previousRecord = txResult.previous;
    updatedRecord = txResult.current;
  } catch (err) {
    if (cleanUid === input.actorUid.trim()) {
      await recordMandatoryAuditAsync({
        actorUid: input.actorUid,
        actorEmail: input.actorEmail || input.email,
        actorRole: previousRecord?.role ?? 'System',
        targetUid: cleanUid,
        category: 'ADMIN',
        action: 'SELF_MODIFICATION_DENIED',
        outcome: 'DENIED',
        path: `/api/admin/users/${cleanUid}/assignment`,
        resourceId: cleanUid,
        branchId: previousRecord?.branchId,
        detail: 'Blocked self-modification attempt on server role/branch/active assignment.',
      });
    }
    throw err;
  }

  const prevRole = previousRecord?.role ?? 'Unprovisioned';
  const prevBranch = previousRecord?.branchId ?? 'None';
  const prevActive = previousRecord ? String(previousRecord.active) : 'None';
  const reasonText = input.reason?.trim() || 'Administrative assignment';

  await recordMandatoryAuditAsync({
    actorUid: input.actorUid,
    actorEmail: input.actorEmail || 'system-admin',
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    targetUid: updatedRecord.uid,
    category: 'ADMIN',
    action:
      previousRecord && previousRecord.active !== updatedRecord.active
        ? 'ACCOUNT_STATUS_CHANGED'
        : 'ROLE_ASSIGNED',
    outcome: 'SUCCESS',
    path: `/api/admin/users/${updatedRecord.uid}/assignment`,
    resourceId: updatedRecord.uid,
    branchId: updatedRecord.branchId,
    detail: `Role ${prevRole} -> ${updatedRecord.role}${updatedRecord.groupIds ? ` (groups: ${updatedRecord.groupIds.join(', ')})` : ''}; branch ${prevBranch} -> ${updatedRecord.branchId}; active ${prevActive} -> ${updatedRecord.active}; reason: ${reasonText}`,
    metadata: {
      previousRole: prevRole,
      newRole: updatedRecord.role,
      previousBranchId: prevBranch,
      newBranchId: updatedRecord.branchId,
      previousActive: prevActive,
      newActive: String(updatedRecord.active),
      reason: reasonText.slice(0, 120),
    },
  });

  return { ...updatedRecord };
}

export async function provisionServerUserByEmailAsync(input: {
  email: string;
  displayName?: string;
  groupIds: string[];
  branchId?: string;
  allowedBranchIds?: string[];
  active?: boolean;
  actorUid: string;
  actorEmail: string;
  reason: string;
}): Promise<ServerUserAssignment> {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new AuthActionError('A valid employee email address is required.', 400);
  }
  if (normalizedEmail === input.actorEmail.trim().toLowerCase()) {
    throw new AuthActionError('Administrators cannot re-provision or alter their own account.', 403);
  }

  const existingUsers = await activePersistence.users.listUsers(500);
  const existingByEmail = existingUsers.find(
    (u) => u.email.trim().toLowerCase() === normalizedEmail,
  );
  if (existingByEmail) {
    throw new AuthActionError(
      `User account '${normalizedEmail}' already exists. Edit their existing assignment instead.`,
      409,
    );
  }

  const inviteUid = `invited_${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 16)}`;
  const created = await setServerUserAssignmentAsync({
    uid: inviteUid,
    email: normalizedEmail,
    displayName: input.displayName,
    groupIds: input.groupIds,
    branchId: input.branchId,
    allowedBranchIds: input.allowedBranchIds,
    active: input.active ?? true,
    actorUid: input.actorUid,
    actorEmail: input.actorEmail,
    reason: input.reason,
  });

  // Mark pending invite status cleanly so the admin directory distinguishes pending sign-in vs active UID
  const pendingRecord: ServerUserAssignment = {
    ...created,
    invitedPending: true,
  };
  await activePersistence.users.saveUserAssignment(pendingRecord);
  return pendingRecord;
}

function timingSafeSecretEquals(supplied: string, expected: string): boolean {
  const suppliedDigest = crypto.createHash('sha256').update(supplied.trim(), 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected.trim(), 'utf8').digest();
  return crypto.timingSafeEqual(suppliedDigest, expectedDigest);
}

export async function bootstrapSystemAdminWithSecret(params: {
  uid: string;
  email: string;
  displayName: string;
  suppliedSecret: string;
  env?: NodeJS.ProcessEnv;
}): Promise<ServerUserAssignment> {
  const env = params.env ?? process.env;
  const expectedSecret = (env.AMU_ADMIN_BOOTSTRAP_SECRET || '').trim();
  if (!expectedSecret) {
    throw new AuthActionError(
      'Administrator secret bootstrap is disabled (AMU_ADMIN_BOOTSTRAP_SECRET not configured).',
      503,
    );
  }

  if (!timingSafeSecretEquals(params.suppliedSecret, expectedSecret)) {
    await recordAuditAsync({
      actorUid: params.uid,
      actorEmail: params.email,
      actorRole: 'Unauthenticated',
      targetUid: params.uid,
      category: 'ADMIN',
      action: 'ADMIN_BOOTSTRAP',
      outcome: 'DENIED',
      path: '/api/admin/bootstrap',
      resourceId: params.uid,
      detail: 'Invalid administrator bootstrap secret.',
    });
    throw new AuthActionError('Forbidden: Invalid administrator bootstrap secret.', 403);
  }

  let record: ServerUserAssignment;
  try {
    record = await activePersistence.users.bootstrapFirstAdmin(params.uid, (existing) => ({
      uid: params.uid,
      email: params.email.trim().toLowerCase(),
      displayName: params.displayName || params.email.split('@')[0],
      role: EnterpriseRole.SYSTEM_ADMIN,
      groupIds: [BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN],
      branchId: existing?.branchId || DEFAULT_BRANCH_ID,
      departmentSelected: true,
      active: true,
      provisioned: true,
      updatedAt: new Date().toISOString(),
      updatedByUid: 'bootstrap-secret',
      lastChangeReason: 'Initial System Administrator bootstrap',
    }));
  } catch (err) {
    if (err instanceof AuthBootstrapConflictError) {
      await recordAuditAsync({
        actorUid: params.uid,
        actorEmail: params.email,
        actorRole: 'System',
        targetUid: params.uid,
        category: 'ADMIN',
        action: 'ADMIN_BOOTSTRAP',
        outcome: 'DENIED',
        path: '/api/admin/bootstrap',
        resourceId: params.uid,
        detail: 'Bootstrap rejected because an active System Administrator already exists.',
      });
      throw new AuthActionError(err.message, 409);
    }
    throw err;
  }

  await recordMandatoryAuditAsync({
    actorUid: params.uid,
    actorEmail: record.email,
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    targetUid: params.uid,
    category: 'ADMIN',
    action: 'ADMIN_BOOTSTRAP',
    outcome: 'SUCCESS',
    path: '/api/admin/bootstrap',
    resourceId: params.uid,
    branchId: record.branchId,
    detail: `Initialized first System Administrator (${record.email}).`,
  });

  return { ...record };
}

export async function claimFirstAdminIfNoneAsync(params: {
  uid: string;
  email: string;
  displayName?: string;
  preferredBranchId?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<boolean> {
  const env = params.env ?? process.env;
  if (isExplicitProvisioningRequired(env)) return false;
  if (
    testBootstrapAdminEmails.size > 0 ||
    parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_EMAILS, true).size > 0 ||
    parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_UIDS, false).size > 0
  ) {
    return false;
  }

  const cleanUid = params.uid.trim();
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!cleanUid || !normalizedEmail) return false;

  if (await activePersistence.users.hasSystemAdmin()) {
    return false;
  }

  const existingCheck = await activePersistence.users.getUserByUid(cleanUid);
  if (existingCheck) {
    if (existingCheck.role === EnterpriseRole.SYSTEM_ADMIN) return false;
    if (
      existingCheck.updatedByUid &&
      existingCheck.updatedByUid !== 'auto-provision-auditor' &&
      existingCheck.updatedByUid !== 'self-registration-department'
    ) {
      return false;
    }
  }

  const cleanPreferredBranch =
    typeof params.preferredBranchId === 'string' &&
    isValidConfiguredDepartmentId(params.preferredBranchId.trim())
      ? normalizeDepartmentId(params.preferredBranchId.trim())
      : undefined;

  let record: ServerUserAssignment;
  try {
    record = await activePersistence.users.bootstrapFirstAdmin(cleanUid, (existing) => {
      if (
        existing?.updatedByUid &&
        existing.updatedByUid !== 'auto-provision-auditor' &&
        existing.updatedByUid !== 'self-registration-department'
      ) {
        throw new AuthBootstrapConflictError(
          'Existing managed user assignment cannot be auto-promoted.',
        );
      }
      return {
        uid: cleanUid,
        email: normalizedEmail,
        displayName: (
          params.displayName?.trim() ||
          existing?.displayName ||
          normalizedEmail.split('@')[0] ||
          'Administrator'
        ).slice(0, 120),
        role: EnterpriseRole.SYSTEM_ADMIN,
        groupIds: [BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN],
        branchId: cleanPreferredBranch || existing?.branchId || DEFAULT_BRANCH_ID,
        departmentSelected: true,
        active: true,
        provisioned: true,
        updatedAt: new Date().toISOString(),
        updatedByUid: 'first-signup-admin',
        lastChangeReason: 'Automatic first sign-up System Administrator claim',
      };
    });
  } catch (err) {
    if (err instanceof AuthBootstrapConflictError) {
      return false;
    }
    throw err;
  }

  await recordMandatoryAuditAsync({
    actorUid: cleanUid,
    actorEmail: record.email,
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    targetUid: cleanUid,
    category: 'ADMIN',
    action: 'FIRST_SIGNUP_ADMIN_BOOTSTRAP',
    outcome: 'SUCCESS',
    path: '/api/auth',
    resourceId: cleanUid,
    branchId: record.branchId,
    detail: `First verified account (${record.email}) automatically claimed System Administrator access.`,
  });

  return true;
}

export function resetServerAuthStateForTests(options: {
  bootstrapAdminEmail?: string;
} = {}): void {
  testBootstrapAdminEmails.clear();
  testBootstrapAdminEmails.add(
    (options.bootstrapAdminEmail ?? BOOTSTRAP_ADMIN_EMAIL).trim().toLowerCase(),
  );
  activePersistence = new InMemoryAuthPersistence();
}

export async function setOwnInitialDepartmentAsync(input: {
  uid: string;
  email: string;
  displayName?: string;
  departmentId: unknown;
}): Promise<{
  uid: string;
  email: string;
  branchId: string;
  departmentId: string;
  departmentName: string;
  departmentSelected: true;
}> {
  const cleanUid = input.uid.trim();
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!cleanUid || !normalizedEmail) {
    throw new AuthActionError('Verified account identity is required.', 401);
  }
  const cleanDept = typeof input.departmentId === 'string' ? input.departmentId.trim() : '';
  if (!isValidConfiguredDepartmentId(cleanDept)) {
    throw new AuthActionError(
      'Select a valid active department group configured by your administrator.',
      400,
    );
  }

  let alreadyLocked = false;
  const txResult = await activePersistence.users.updateUserAssignment(cleanUid, (existing) => {
    if (existing) {
      if (existing.departmentSelected || existing.role === EnterpriseRole.SYSTEM_ADMIN) {
        alreadyLocked = true;
        return existing;
      }
      if (
        existing.updatedByUid &&
        existing.updatedByUid !== 'auto-provision-auditor' &&
        existing.updatedByUid !== 'self-registration-department'
      ) {
        alreadyLocked = true;
        return existing;
      }
      const isAutoProvisionedPlaceholder =
        existing.updatedByUid === 'auto-provision-auditor' &&
        existing.role === EnterpriseRole.AUDITOR &&
        (!existing.groupIds || existing.groupIds.length === 0);
      return {
        ...existing,
        ...(isAutoProvisionedPlaceholder
          ? {
              role: EnterpriseRole.SALES_REP,
              groupIds: [BUILT_IN_AMU_GROUP_IDS.SALES_REP],
            }
          : {}),
        branchId: cleanDept,
        allowedBranchIds: [cleanDept],
        departmentSelected: true,
        updatedAt: new Date().toISOString(),
        updatedByUid: 'self-registration-department',
      };
    }
    return {
      uid: cleanUid,
      email: normalizedEmail,
      displayName: (input.displayName?.trim() || normalizedEmail.split('@')[0] || 'User').slice(0, 120),
      role: EnterpriseRole.SALES_REP,
      groupIds: [BUILT_IN_AMU_GROUP_IDS.SALES_REP],
      branchId: cleanDept,
      allowedBranchIds: [cleanDept],
      departmentSelected: true,
      active: true,
      provisioned: true,
      updatedAt: new Date().toISOString(),
      updatedByUid: 'self-registration-department',
    };
  });

  if (alreadyLocked) {
    throw new AuthActionError(
      'Your department group is already assigned. Contact your administrator to change departments.',
      409,
    );
  }

  await recordAuditAsync({
    actorUid: cleanUid,
    actorEmail: normalizedEmail,
    actorRole: txResult.current.role,
    targetUid: cleanUid,
    category: 'AUTH',
    action: 'DEPARTMENT_SELECTED',
    outcome: 'SUCCESS',
    path: '/api/auth/register-department',
    resourceId: cleanDept,
    branchId: cleanDept,
    detail: `User selected initial department group '${getConfiguredDepartmentLabel(cleanDept)}'.`,
  });

  return {
    uid: cleanUid,
    email: normalizedEmail,
    branchId: cleanDept,
    departmentId: cleanDept,
    departmentName: getConfiguredDepartmentLabel(cleanDept),
    departmentSelected: true,
  };
}

export function isBranchAuthorized(authContext: AuthContext, branchId: string): boolean {
  const cleanBranchId = normalizeDepartmentId(branchId);
  if (!cleanBranchId) return false;
  if (authContext.allowAllBranches) return true;
  return authContext.allowedBranchIds.some((id) => normalizeDepartmentId(id) === cleanBranchId);
}

export function recordBranchDenialAudit(
  authContext: AuthContext,
  path: string,
  requestedBranchId: string,
): void {
  recordAuditSync({
    actorUid: authContext.uid,
    actorEmail: authContext.email,
    actorRole: authContext.role,
    category: 'BRANCH',
    action: 'AUTHZ_DENIED',
    outcome: 'DENIED',
    path,
    resourceId: requestedBranchId,
    branchId: authContext.branchId,
    detail: `Unauthorized department request '${requestedBranchId}' (allowed: [${authContext.allowedBranchIds.join(', ')}])`,
  });
}

function toAuthContext(
  record: ServerUserAssignment,
  emailVerified: boolean,
  allGroups?: AmuGroup[],
): AuthContext {
  const primaryBranchId = normalizeDepartmentId(record.branchId);
  const allowedBranchIds = record.allowedBranchIds?.length
    ? Array.from(new Set([primaryBranchId, ...record.allowedBranchIds.map((id) => normalizeDepartmentId(id))]))
    : [primaryBranchId];

  if (record.groupIds && record.groupIds.length > 0) {
    const groupPool = allGroups ?? getDefaultBuiltInAmuGroups();
    const byId = new Map(groupPool.map((g) => [g.id, g]));
    const assignedGroups = record.groupIds
      .map((gid) => byId.get(gid))
      .filter((g): g is AmuGroup => Boolean(g));
    const resolved = resolveEffectiveAccessFromGroups({
      groups: assignedGroups,
      fallbackRole: record.role,
    });
    const isSystemAdmin =
      resolved.role === EnterpriseRole.SYSTEM_ADMIN ||
      record.role === EnterpriseRole.SYSTEM_ADMIN;
    const allowAllBranches =
      isSystemAdmin ||
      resolved.allowAllBranches ||
      ENTERPRISE_WIDE_BRANCH_ROLES.has(resolved.role);
    return {
      uid: record.uid,
      email: record.email,
      emailVerified,
      displayName: record.displayName,
      role: isSystemAdmin ? EnterpriseRole.SYSTEM_ADMIN : resolved.role,
      branchId: primaryBranchId,
      allowedBranchIds,
      allowAllBranches,
      departmentSelected: Boolean(isSystemAdmin || record.departmentSelected || allowAllBranches),
      active: record.active,
      permissions: isSystemAdmin
        ? { ...ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN] }
        : resolved.permissions,
      groupIds: resolved.groupIds,
      groupNames: resolved.groupNames,
      allowedAgents: isSystemAdmin ? [...ALL_AGENT_KEYS] : resolved.allowedAgents,
    };
  }

  const isSystemAdmin = record.role === EnterpriseRole.SYSTEM_ADMIN;
  const allowAllBranches = isSystemAdmin || ENTERPRISE_WIDE_BRANCH_ROLES.has(record.role);
  return {
    uid: record.uid,
    email: record.email,
    emailVerified,
    displayName: record.displayName,
    role: record.role,
    branchId: primaryBranchId,
    allowedBranchIds,
    allowAllBranches,
    departmentSelected: Boolean(isSystemAdmin || record.departmentSelected || allowAllBranches),
    active: record.active,
    permissions: { ...ROLE_PERMISSIONS[record.role] },
    ...(isSystemAdmin ? { allowedAgents: [...ALL_AGENT_KEYS] } : {}),
  };
}

export function resolveServerAuthContext(claims: VerifiedTokenClaims): AuthContext {
  const uid = claims.uid;
  const email = (claims.email ?? '').trim().toLowerCase();
  const emailVerified = claims.email_verified === true;
  const displayName = (claims.name ?? email.split('@')[0] ?? 'User').trim();

  if (!uid || !email || !emailVerified) {
    throw new AuthActionError('Verified Firebase identity with email is required.', 403);
  }
  if (!activePersistence.syncUsers) {
    throw new AuthPersistenceUnavailableError(
      'Synchronous auth resolution unavailable on async persistence backend.',
    );
  }

  const isBootstrapAdmin = isConfiguredBootstrapAdmin(uid, email);
  let record = activePersistence.syncUsers.getUserByUid(uid);

  if (!record) {
    if (isExplicitProvisioningRequired() && !isBootstrapAdmin) {
      recordAuditSync({
        actorUid: uid,
        actorEmail: email,
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'UNPROVISIONED_BLOCKED',
        outcome: 'DENIED',
        path: '/api/auth',
        resourceId: uid,
        detail: 'Blocked unprovisioned verified user under strict provisioning policy.',
      });
      throw new AuthActionError('Forbidden: Enterprise account is not provisioned.', 403);
    }

    record = {
      uid,
      email,
      displayName,
      role: isBootstrapAdmin ? EnterpriseRole.SYSTEM_ADMIN : EnterpriseRole.AUDITOR,
      branchId: DEFAULT_BRANCH_ID,
      active: true,
      provisioned: true,
      updatedAt: new Date().toISOString(),
      updatedByUid: isBootstrapAdmin ? 'bootstrap-config' : 'auto-provision-auditor',
    };
    activePersistence.syncUsers.saveUserAssignment(record);
  } else if (isBootstrapAdmin && (record.role !== EnterpriseRole.SYSTEM_ADMIN || !record.active)) {
    record = {
      ...record,
      role: EnterpriseRole.SYSTEM_ADMIN,
      active: true,
      updatedAt: new Date().toISOString(),
      updatedByUid: 'bootstrap-config',
    };
    activePersistence.syncUsers.saveUserAssignment(record);
  }

  return toAuthContext(record, emailVerified);
}

export async function resolveServerAuthContextAsync(
  claims: VerifiedTokenClaims,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AuthContext> {
  const uid = claims.uid;
  const email = (claims.email ?? '').trim().toLowerCase();
  const emailVerified = claims.email_verified === true;
  const displayName = (claims.name ?? email.split('@')[0] ?? 'User').trim();

  if (!uid || !email || !emailVerified) {
    throw new AuthActionError('Verified Firebase identity with email is required.', 403);
  }

  const isBootstrapAdmin = isConfiguredBootstrapAdmin(uid, email, env);
  const isTestFixtureBootstrap =
    isBootstrapAdmin &&
    testBootstrapAdminEmails.has(email) &&
    !parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_EMAILS, true).has(email) &&
    !parseCsvEnvSet(env.AMU_BOOTSTRAP_ADMIN_UIDS, false).has(uid.trim());
  let record = await activePersistence.users.getUserByUid(uid);

  if (!record) {
    // Check if an AMU Administrator pre-provisioned/invited this verified employee email
    const invitedMatch = activePersistence.users.getUserByEmail
      ? await activePersistence.users.getUserByEmail(email)
      : (await activePersistence.users.listUsers(500)).find(
          (u) => u.email.trim().toLowerCase() === email && u.uid.startsWith('invited_'),
        ) ?? null;

    if (invitedMatch && invitedMatch.uid !== uid) {
      const boundRecord: ServerUserAssignment = {
        ...invitedMatch,
        uid,
        displayName: invitedMatch.displayName || displayName,
        ...(isBootstrapAdmin ? { role: EnterpriseRole.SYSTEM_ADMIN, active: true } : {}),
        invitedPending: false,
        updatedAt: new Date().toISOString(),
        updatedByUid: 'invite-claimed',
      };
      delete boundRecord.invitedPending;
      await activePersistence.users.saveUserAssignment(boundRecord);
      if (activePersistence.users.deleteUserByUid && invitedMatch.uid.startsWith('invited_')) {
        await activePersistence.users.deleteUserByUid(invitedMatch.uid);
      }
      await recordAuditAsync({
        actorUid: uid,
        actorEmail: email,
        actorRole: boundRecord.role,
        targetUid: uid,
        category: 'AUTH',
        action: 'USER_INVITE_CLAIMED',
        outcome: 'SUCCESS',
        path: '/api/auth',
        resourceId: uid,
        branchId: boundRecord.branchId,
        detail: `Verified login claimed pre-provisioned workspace account (${boundRecord.groupIds?.join(', ') || boundRecord.role}).`,
      });
      record = boundRecord;
    }
  }

  if (!record) {
    if (isExplicitProvisioningRequired(env) && !isBootstrapAdmin) {
      await recordAuditAsync({
        actorUid: uid,
        actorEmail: email,
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'UNPROVISIONED_BLOCKED',
        outcome: 'DENIED',
        path: '/api/auth',
        resourceId: uid,
        detail: 'Blocked unprovisioned verified user under strict provisioning policy.',
      });
      throw new AuthActionError('Forbidden: Enterprise account is not provisioned.', 403);
    }

    const isSyntheticDemo =
      (env.AMU_DATA_SOURCE_MODE || '').trim().toLowerCase() === 'synthetic-demo';
    record = {
      uid,
      email,
      displayName,
      role: isBootstrapAdmin ? EnterpriseRole.SYSTEM_ADMIN : EnterpriseRole.AUDITOR,
      ...(isBootstrapAdmin && !isTestFixtureBootstrap
        ? {
            groupIds: isSyntheticDemo
              ? [
                  BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN,
                  BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER,
                  BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER,
                ]
              : [BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN],
          }
        : {}),
      branchId: DEFAULT_BRANCH_ID,
      active: true,
      provisioned: true,
      updatedAt: new Date().toISOString(),
      updatedByUid: isBootstrapAdmin ? 'bootstrap-config' : 'auto-provision-auditor',
    };
    await activePersistence.users.saveUserAssignment(record);

    await recordAuditAsync({
      actorUid: uid,
      actorEmail: email,
      actorRole: record.role,
      targetUid: uid,
      category: 'AUTH',
      action: isBootstrapAdmin ? 'ADMIN_BOOTSTRAP' : 'USER_PROVISIONED',
      outcome: 'SUCCESS',
      path: '/api/auth',
      resourceId: uid,
      branchId: record.branchId,
      detail: `Provisioned verified user as ${record.role} (${record.branchId}).`,
    });
  } else if (isBootstrapAdmin) {
    const isSyntheticDemo =
      (env.AMU_DATA_SOURCE_MODE || '').trim().toLowerCase() === 'synthetic-demo';
    const currentGroups = record.groupIds ?? [];
    const needsDemoFullGroups =
      isSyntheticDemo &&
      !isTestFixtureBootstrap &&
      (currentGroups.length === 0 ||
        !currentGroups.includes(BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER) ||
        !currentGroups.includes(BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER));
    if (record.role !== EnterpriseRole.SYSTEM_ADMIN || !record.active || needsDemoFullGroups) {
      const nextGroupIds =
        !isTestFixtureBootstrap && isSyntheticDemo
          ? Array.from(
              new Set([
                ...currentGroups,
                BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN,
                BUILT_IN_AMU_GROUP_IDS.GENERAL_MANAGER,
                BUILT_IN_AMU_GROUP_IDS.SALES_MANAGER,
              ]),
            )
          : !isTestFixtureBootstrap && currentGroups.length === 0
            ? [BUILT_IN_AMU_GROUP_IDS.AMU_ADMIN]
            : record.groupIds;
      record = {
        ...record,
        role: EnterpriseRole.SYSTEM_ADMIN,
        ...(nextGroupIds ? { groupIds: nextGroupIds } : {}),
        active: true,
        updatedAt: new Date().toISOString(),
        updatedByUid: 'bootstrap-config',
        lastChangeReason: 'Bootstrap administrator configuration promotion',
      };
      await activePersistence.users.saveUserAssignment(record);

      await recordAuditAsync({
        actorUid: uid,
        actorEmail: email,
        actorRole: record.role,
        targetUid: uid,
        category: 'ADMIN',
        action: 'ADMIN_BOOTSTRAP',
        outcome: 'SUCCESS',
        path: '/api/auth',
        resourceId: uid,
        branchId: record.branchId,
        detail: `Promoted existing verified user to ${record.role} via bootstrap configuration.`,
      });
    }
  }

  const allGroups = record.groupIds?.length ? await listServerAmuGroupsAsync() : undefined;
  return toAuthContext(record, emailVerified, allGroups);
}

export async function verifyAnyBearerToken(token: string): Promise<VerifiedTokenClaims> {
  if (isEmailSessionToken(token)) {
    return verifyEmailSessionToken(token);
  }
  return adminAuth.verifyIdToken(token);
}

export function buildRequireAuth(
  verifyToken: TokenVerifier = verifyAnyBearerToken,
) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const reqPath = req.originalUrl || req.path;
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      await recordAuditAsync({
        actorUid: 'anonymous',
        actorEmail: 'anonymous',
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'AUTH_FAILED',
        outcome: 'DENIED',
        path: reqPath,
        detail: 'Missing Bearer authentication token.',
      });
      res.status(401).json({ error: 'Unauthorized: Missing Bearer token.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      await recordAuditAsync({
        actorUid: 'anonymous',
        actorEmail: 'anonymous',
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'AUTH_FAILED',
        outcome: 'DENIED',
        path: reqPath,
        detail: 'Empty Bearer authentication token.',
      });
      res.status(401).json({ error: 'Unauthorized: Empty Bearer token.' });
      return;
    }

    let decoded: VerifiedTokenClaims;
    try {
      decoded = await verifyToken(token);
    } catch (error) {
      console.error('Firebase ID token verification failed:', error);
      await recordAuditAsync({
        actorUid: 'unknown',
        actorEmail: 'unknown',
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'AUTH_FAILED',
        outcome: 'DENIED',
        path: reqPath,
        detail: 'Invalid or expired Firebase ID token.',
      });
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
      return;
    }

    if (decoded.email_verified !== true || !decoded.email) {
      await recordAuditAsync({
        actorUid: decoded.uid || 'unknown',
        actorEmail: decoded.email || 'unknown',
        actorRole: 'Unauthenticated',
        category: 'AUTH',
        action: 'AUTH_FAILED',
        outcome: 'DENIED',
        path: reqPath,
        resourceId: decoded.uid,
        detail: 'Rejected identity with unverified email.',
      });
      res.status(403).json({ error: 'Forbidden: Verified email required.' });
      return;
    }

    try {
      const authContext = await resolveServerAuthContextAsync(decoded);
      if (!authContext.active) {
        await recordAuditAsync({
          actorUid: authContext.uid,
          actorEmail: authContext.email,
          actorRole: authContext.role,
          category: 'AUTH',
          action: 'INACTIVE_BLOCKED',
          outcome: 'DENIED',
          path: reqPath,
          resourceId: authContext.uid,
          branchId: authContext.branchId,
          detail: 'Blocked request from deactivated enterprise account.',
        });
        res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
        return;
      }

      await recordAuditAsync({
        actorUid: authContext.uid,
        actorEmail: authContext.email,
        actorRole: authContext.role,
        category: 'AUTH',
        action: 'AUTH_CONTEXT_RESOLVED',
        outcome: 'SUCCESS',
        path: reqPath,
        resourceId: authContext.uid,
        branchId: authContext.branchId,
        detail: `Verified auth context (${authContext.role}, branch=${authContext.branchId}).`,
      });

      req.user = decoded;
      req.authContext = authContext;
      next();
    } catch (error) {
      if (error instanceof AuthPersistenceUnavailableError) {
        res.status(503).json({ error: error.message });
        return;
      }
      if (error instanceof AuthActionError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Authorization persistence error:', error);
      res.status(503).json({ error: 'Service Unavailable: Authorization verification failed.' });
    }
  };
}

export const requireAuth = buildRequireAuth();

export function requirePermission(...required: Array<keyof RolePermissions>) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.authContext;
    if (!ctx) {
      res.status(401).json({ error: 'Unauthorized: Authentication context missing.' });
      return;
    }
    if (!ctx.active) {
      res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
      return;
    }

    const missing = required.filter((perm) => !ctx.permissions[perm]);
    if (missing.length > 0) {
      recordAuditSync({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        category: 'AUTHZ',
        action: 'AUTHZ_DENIED',
        outcome: 'DENIED',
        path: req.originalUrl || req.path,
        branchId: ctx.branchId,
        detail: `Missing required permission(s): ${missing.join(', ')}`,
      });
      res.status(403).json({
        error: `Forbidden: Role '${ctx.role}' lacks required permission (${missing.join(', ')}).`,
      });
      return;
    }

    next();
  };
}

export function requireAnyPermission(...candidates: Array<keyof RolePermissions>) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.authContext;
    if (!ctx) {
      res.status(401).json({ error: 'Unauthorized: Authentication context missing.' });
      return;
    }
    if (!ctx.active) {
      res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
      return;
    }

    const hasOne = candidates.some((perm) => ctx.permissions[perm]);
    if (!hasOne) {
      recordAuditSync({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        category: 'AUTHZ',
        action: 'AUTHZ_DENIED',
        outcome: 'DENIED',
        path: req.originalUrl || req.path,
        branchId: ctx.branchId,
        detail: `Requires one of: ${candidates.join(', ')}`,
      });
      res.status(403).json({
        error: `Forbidden: Role '${ctx.role}' lacks authorization for this action.`,
      });
      return;
    }

    next();
  };
}

export function requireAnyAgent(...candidates: AgentKey[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.authContext;
    if (!ctx) {
      res.status(401).json({ error: 'Unauthorized: Authentication context missing.' });
      return;
    }
    if (!ctx.active) {
      res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
      return;
    }
    if (Array.isArray(ctx.allowedAgents)) {
      const permitted = candidates.some((agent) => ctx.allowedAgents!.includes(agent));
      if (!permitted) {
        recordAuditSync({
          actorUid: ctx.uid,
          actorEmail: ctx.email,
          actorRole: ctx.role,
          category: 'AUTHZ',
          action: 'AUTHZ_DENIED',
          outcome: 'DENIED',
          path: req.originalUrl || req.path,
          branchId: ctx.branchId,
          detail: `Agent access denied. Requires one of [${candidates.join(', ')}]; granted=[${ctx.allowedAgents.join(', ') || 'none'}].`,
        });
        res.status(403).json({
          error: `Forbidden: Your assigned access groups do not authorize access to the required assistant (${candidates.join(' or ')}).`,
        });
        return;
      }
    }

    next();
  };
}

export function requireRole(...allowedRoles: EnterpriseRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const ctx = req.authContext;
    if (!ctx) {
      res.status(401).json({ error: 'Unauthorized: Authentication context missing.' });
      return;
    }
    if (!ctx.active) {
      res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
      return;
    }
    if (!allowedRoles.includes(ctx.role)) {
      recordAuditSync({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        category: 'AUTHZ',
        action: 'AUTHZ_DENIED',
        outcome: 'DENIED',
        path: req.originalUrl || req.path,
        branchId: ctx.branchId,
        detail: `Requires role in [${allowedRoles.join(', ')}]`,
      });
      res.status(403).json({
        error: `Forbidden: Role '${ctx.role}' is not authorized for this endpoint.`,
      });
      return;
    }

    next();
  };
}
