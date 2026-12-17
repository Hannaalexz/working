import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AuthContext,
  type RolePermissions,
} from '../types/enterprise.ts';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

export const adminAuth = getAuth(adminApp);

export const BOOTSTRAP_ADMIN_EMAIL = 'hannaalexz12@gmail.com';
const DEFAULT_BRANCH_ID = 'branch_addis_hq';
const ENTERPRISE_WIDE_BRANCH_ROLES = new Set<EnterpriseRole>([
  EnterpriseRole.SYSTEM_ADMIN,
  EnterpriseRole.EXECUTIVE,
]);

export interface VerifiedTokenClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

export type TokenVerifier = (token: string) => Promise<VerifiedTokenClaims>;

export interface ServerUserAssignment {
  uid: string;
  email: string;
  displayName: string;
  role: EnterpriseRole;
  branchId: string;
  allowedBranchIds?: string[];
  active: boolean;
  updatedAt: string;
  updatedByUid?: string;
}

export interface ServerAuthAuditEvent {
  id: string;
  timestamp: string;
  actorUid: string;
  actorEmail: string;
  actorRole: EnterpriseRole | 'Unauthenticated';
  action: 'AUTHZ_DENIED' | 'ROLE_ASSIGNED' | 'INACTIVE_BLOCKED';
  path: string;
  detail: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken | VerifiedTokenClaims;
  authContext?: AuthContext;
}

const userDirectoryByUid = new Map<string, ServerUserAssignment>();
const authAuditEvents: ServerAuthAuditEvent[] = [];

function recordAuthAudit(event: Omit<ServerAuthAuditEvent, 'id' | 'timestamp'>): void {
  authAuditEvents.push({
    id: `auth_aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...event,
  });
  if (authAuditEvents.length > 500) {
    authAuditEvents.shift();
  }
}

export function getServerAuthAuditEvents(): ServerAuthAuditEvent[] {
  return [...authAuditEvents];
}

export function getServerUserDirectory(): ServerUserAssignment[] {
  return Array.from(userDirectoryByUid.values()).map((entry) => ({ ...entry }));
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
}): ServerUserAssignment {
  const normalizedEmail = input.email.trim().toLowerCase();
  if (!input.uid.trim() || !normalizedEmail) {
    throw new Error('Both uid and email are required for server role assignment.');
  }
  if (input.uid.trim() === input.actorUid.trim()) {
    throw new Error('Users cannot promote themselves, change their own role, or deactivate themselves.');
  }
  if (!Object.values(EnterpriseRole).includes(input.role)) {
    throw new Error(`Invalid enterprise role: ${String(input.role)}`);
  }
  if (normalizedEmail === BOOTSTRAP_ADMIN_EMAIL && input.role !== EnterpriseRole.SYSTEM_ADMIN) {
    throw new Error('Bootstrap System Administrator role cannot be downgraded.');
  }
  if (normalizedEmail === BOOTSTRAP_ADMIN_EMAIL && input.active === false) {
    throw new Error('Bootstrap System Administrator cannot be deactivated.');
  }

  const existing = userDirectoryByUid.get(input.uid);
  const resolvedBranchId = (input.branchId ?? existing?.branchId ?? DEFAULT_BRANCH_ID).trim();
  const explicitBranches = input.allowedBranchIds ?? existing?.allowedBranchIds;
  const normalizedAllowedBranches = explicitBranches
    ? Array.from(new Set([resolvedBranchId, ...explicitBranches.map((b) => b.trim()).filter(Boolean)]))
    : undefined;

  const record: ServerUserAssignment = {
    uid: input.uid,
    email: normalizedEmail,
    displayName: (input.displayName ?? existing?.displayName ?? normalizedEmail.split('@')[0]).trim(),
    role: input.role,
    branchId: resolvedBranchId,
    ...(normalizedAllowedBranches ? { allowedBranchIds: normalizedAllowedBranches } : {}),
    active: input.active ?? existing?.active ?? true,
    updatedAt: new Date().toISOString(),
    updatedByUid: input.actorUid,
  };
  userDirectoryByUid.set(input.uid, record);

  recordAuthAudit({
    actorUid: input.actorUid,
    actorEmail: 'system-admin',
    actorRole: EnterpriseRole.SYSTEM_ADMIN,
    action: 'ROLE_ASSIGNED',
    path: `/api/admin/users/${input.uid}/role`,
    detail: `Assigned role ${record.role} (branch=${record.branchId}, active=${record.active}) to ${record.email}`,
  });

  return { ...record };
}

export function resetServerAuthStateForTests(): void {
  userDirectoryByUid.clear();
  authAuditEvents.length = 0;
}

export function isBranchAuthorized(authContext: AuthContext, branchId: string): boolean {
  const cleanBranchId = branchId.trim();
  if (!cleanBranchId) return false;
  if (authContext.allowAllBranches) return true;
  return authContext.allowedBranchIds.includes(cleanBranchId);
}

export function recordBranchDenialAudit(
  authContext: AuthContext,
  path: string,
  requestedBranchId: string,
): void {
  recordAuthAudit({
    actorUid: authContext.uid,
    actorEmail: authContext.email,
    actorRole: authContext.role,
    action: 'AUTHZ_DENIED',
    path,
    detail: `Unauthorized branch request '${requestedBranchId}' (allowed: [${authContext.allowedBranchIds.join(', ')}])`,
  });
}

export function resolveServerAuthContext(claims: VerifiedTokenClaims): AuthContext {
  const uid = claims.uid;
  const email = (claims.email ?? '').trim().toLowerCase();
  const emailVerified = claims.email_verified === true;
  const displayName = (claims.name ?? email.split('@')[0] ?? 'User').trim();

  if (!uid || !email || !emailVerified) {
    throw new Error('Verified Firebase identity with email is required.');
  }

  const isBootstrapAdmin = email === BOOTSTRAP_ADMIN_EMAIL;
  let record = userDirectoryByUid.get(uid);

  if (!record) {
    record = {
      uid,
      email,
      displayName,
      role: isBootstrapAdmin ? EnterpriseRole.SYSTEM_ADMIN : EnterpriseRole.AUDITOR,
      branchId: DEFAULT_BRANCH_ID,
      active: true,
      updatedAt: new Date().toISOString(),
    };
    userDirectoryByUid.set(uid, record);
  } else if (isBootstrapAdmin && (record.role !== EnterpriseRole.SYSTEM_ADMIN || !record.active)) {
    record = {
      ...record,
      role: EnterpriseRole.SYSTEM_ADMIN,
      active: true,
      updatedAt: new Date().toISOString(),
    };
    userDirectoryByUid.set(uid, record);
  }

  const allowAllBranches = ENTERPRISE_WIDE_BRANCH_ROLES.has(record.role);
  const allowedBranchIds = record.allowedBranchIds?.length
    ? Array.from(new Set([record.branchId, ...record.allowedBranchIds]))
    : [record.branchId];

  return {
    uid: record.uid,
    email: record.email,
    emailVerified,
    displayName: record.displayName,
    role: record.role,
    branchId: record.branchId,
    allowedBranchIds,
    allowAllBranches,
    active: record.active,
    permissions: { ...ROLE_PERMISSIONS[record.role] },
  };
}

export function buildRequireAuth(
  verifyToken: TokenVerifier = (token) => adminAuth.verifyIdToken(token),
) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Missing Bearer token.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Empty Bearer token.' });
      return;
    }

    try {
      const decoded = await verifyToken(token);
      if (decoded.email_verified !== true || !decoded.email) {
        res.status(403).json({ error: 'Forbidden: Verified email required.' });
        return;
      }

      const authContext = resolveServerAuthContext(decoded);
      if (!authContext.active) {
        recordAuthAudit({
          actorUid: authContext.uid,
          actorEmail: authContext.email,
          actorRole: authContext.role,
          action: 'INACTIVE_BLOCKED',
          path: req.originalUrl || req.path,
          detail: 'Blocked request from deactivated enterprise account.',
        });
        res.status(403).json({ error: 'Forbidden: Enterprise account is deactivated.' });
        return;
      }

      req.user = decoded;
      req.authContext = authContext;
      next();
    } catch (error) {
      console.error('Firebase ID token verification failed:', error);
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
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
      recordAuthAudit({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        action: 'AUTHZ_DENIED',
        path: req.originalUrl || req.path,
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
      recordAuthAudit({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        action: 'AUTHZ_DENIED',
        path: req.originalUrl || req.path,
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
      recordAuthAudit({
        actorUid: ctx.uid,
        actorEmail: ctx.email,
        actorRole: ctx.role,
        action: 'AUTHZ_DENIED',
        path: req.originalUrl || req.path,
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

