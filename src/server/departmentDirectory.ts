import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import {
  DEPARTMENT_GROUPS,
  deriveDepartmentCode,
  getDepartmentLabel,
  normalizeDepartmentId,
  sanitizeDepartmentSlugId,
  type DepartmentDefinition,
} from '../lib/departments.ts';
import type { AuditEventCategory, AuditEventOutcome, Branch, EnterpriseRole } from '../types/enterprise.ts';
import { workspaceDirectory, writeRecord } from './localCatalog.ts';

export interface ConfiguredDepartment extends DepartmentDefinition {
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface DepartmentDirectoryUserRef {
  uid: string;
  branchId: string;
  allowedBranchIds?: string[];
}

interface DepartmentAuditInput {
  actorUid: string;
  actorEmail: string;
  actorRole: EnterpriseRole | 'Unauthenticated' | 'System';
  category: AuditEventCategory;
  action: string;
  outcome: AuditEventOutcome;
  path: string;
  resourceId?: string;
  branchId?: string;
  detail: string;
  metadata?: Record<string, string | number | boolean>;
}

interface DepartmentRouteDeps {
  auth: RequestHandler;
  requireAdmin: RequestHandler;
  listUsers: () => Promise<DepartmentDirectoryUserRef[]>;
  recordAudit: (input: DepartmentAuditInput) => Promise<void>;
}

interface RequestWithAuth {
  authContext?: {
    uid: string;
    email: string;
    role: EnterpriseRole;
    active: boolean;
  };
}

const SLUG_PATTERN = /^dept_[a-z0-9_]{2,48}$/;
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;
const ALLOWED_BODY_KEYS = new Set([
  'name',
  'shortName',
  'code',
  'description',
  'leadName',
  'focusLabel',
  'active',
  'id',
]);

const location = () => join(workspaceDirectory(), 'departments.json');

function defaultSeededDepartments(): ConfiguredDepartment[] {
  return DEPARTMENT_GROUPS.map((dept) => ({
    ...dept,
    active: true,
  }));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeOptionalText(value: unknown, maxLength: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return undefined;
  return value.trim().slice(0, maxLength);
}

function normalizeStoredDepartment(raw: unknown): ConfiguredDepartment | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!SLUG_PATTERN.test(id) || name.length < 2) return null;
  const shortName =
    typeof raw.shortName === 'string' && raw.shortName.trim()
      ? raw.shortName.trim().slice(0, 40)
      : name.slice(0, 40);
  const rawCode = typeof raw.code === 'string' ? raw.code.trim().toUpperCase() : '';
  const code = CODE_PATTERN.test(rawCode) ? rawCode : deriveDepartmentCode(name);
  return {
    id,
    name: name.slice(0, 80),
    shortName,
    code,
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 300) : '',
    leadName: typeof raw.leadName === 'string' ? raw.leadName.trim().slice(0, 80) : '',
    focusLabel: typeof raw.focusLabel === 'string' ? raw.focusLabel.trim().slice(0, 100) : '',
    active: raw.active !== false,
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  };
}

export function readDepartments(): ConfiguredDepartment[] {
  const file = location();
  if (!existsSync(file)) {
    return defaultSeededDepartments();
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return defaultSeededDepartments();
    const valid = parsed
      .map(normalizeStoredDepartment)
      .filter((item): item is ConfiguredDepartment => item !== null);
    return valid.length > 0 ? valid : defaultSeededDepartments();
  } catch {
    return defaultSeededDepartments();
  }
}

export function getActiveDepartments(): ConfiguredDepartment[] {
  return readDepartments().filter((dept) => dept.active);
}

export function findDepartmentById(id: string | undefined | null): ConfiguredDepartment | undefined {
  if (!id) return undefined;
  const normalized = normalizeDepartmentId(id);
  return readDepartments().find((dept) => dept.id === normalized);
}

export function isValidConfiguredDepartmentId(
  value: unknown,
  options?: { allowInactive?: boolean },
): value is string {
  if (typeof value !== 'string') return false;
  const clean = value.trim();
  if (!clean) return false;
  const found = readDepartments().find((dept) => dept.id === clean);
  if (!found) return false;
  return options?.allowInactive ? true : found.active;
}

export function getConfiguredDepartmentLabel(id: string | undefined | null, fallback?: string): string {
  if (!id) return fallback || 'Unassigned';
  const clean = id.trim();
  if (clean.toUpperCase() === 'ALL') return 'All Departments';
  const found = findDepartmentById(clean);
  if (found) return found.name;
  return getDepartmentLabel(clean, fallback);
}

export function toBranches(departments: DepartmentDefinition[]): Branch[] {
  return departments.map((dept) => ({
    id: dept.id,
    name: dept.name,
    city: dept.shortName || dept.name,
    warehouseCode: dept.code,
    managerName: dept.leadName || 'Unassigned',
  }));
}

function saveDepartments(departments: ConfiguredDepartment[]): void {
  writeRecord(location(), departments);
}

function countUsersPerDepartment(users: DepartmentDirectoryUserRef[]): Map<string, number> {
  const counts = new Map<string, Set<string>>();
  const add = (deptId: string, uid: string) => {
    const normalized = normalizeDepartmentId(deptId);
    if (!counts.has(normalized)) counts.set(normalized, new Set());
    counts.get(normalized)!.add(uid);
  };
  for (const user of users) {
    if (user.branchId) add(user.branchId, user.uid);
    if (Array.isArray(user.allowedBranchIds)) {
      for (const id of user.allowedBranchIds) {
        if (id) add(id, user.uid);
      }
    }
  }
  const result = new Map<string, number>();
  for (const [id, set] of counts.entries()) {
    result.set(id, set.size);
  }
  return result;
}

export function createDepartmentRecord(input: unknown): { ok: true; department: ConfiguredDepartment } | { ok: false; status: number; error: string } {
  if (!isPlainRecord(input)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_BODY_KEYS.has(key)) {
      return { ok: false, status: 400, error: `Unsupported field: ${key}.` };
    }
  }
  const name = sanitizeOptionalText(input.name, 80) ?? '';
  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Department name must be between 2 and 80 characters.' };
  }
  const shortName = sanitizeOptionalText(input.shortName, 40) || name.slice(0, 40);
  const rawCode = sanitizeOptionalText(input.code, 20)?.toUpperCase() || '';
  if (rawCode && !CODE_PATTERN.test(rawCode)) {
    return { ok: false, status: 400, error: 'Department code must use 2–20 letters, numbers, underscores, or hyphens.' };
  }
  const code = rawCode || deriveDepartmentCode(name);
  const description = sanitizeOptionalText(input.description, 300) ?? '';
  const leadName = sanitizeOptionalText(input.leadName, 80) ?? '';
  const focusLabel = sanitizeOptionalText(input.focusLabel, 100) ?? '';
  const active = input.active === undefined ? true : input.active;
  if (typeof active !== 'boolean') {
    return { ok: false, status: 400, error: 'Active status must be a boolean.' };
  }

  const rawId = sanitizeOptionalText(input.id, 53)?.toLowerCase();
  const id = rawId ? (rawId.startsWith('dept_') ? rawId : sanitizeDepartmentSlugId(rawId)) : sanitizeDepartmentSlugId(name);
  if (!SLUG_PATTERN.test(id)) {
    return { ok: false, status: 400, error: 'Department identifier must match dept_<name> using lowercase letters, numbers, or underscores.' };
  }

  const existing = readDepartments();
  if (existing.some((dept) => dept.id === id)) {
    return { ok: false, status: 409, error: `A department with ID '${id}' already exists.` };
  }
  if (existing.some((dept) => dept.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, status: 409, error: `A department named '${name}' already exists.` };
  }

  const now = new Date().toISOString();
  const created: ConfiguredDepartment = {
    id,
    name,
    shortName,
    code,
    description,
    leadName,
    focusLabel,
    active,
    createdAt: now,
    updatedAt: now,
  };
  saveDepartments([...existing, created]);
  return { ok: true, department: created };
}

export function updateDepartmentRecord(
  targetId: string,
  input: unknown,
): { ok: true; department: ConfiguredDepartment; previous: ConfiguredDepartment } | { ok: false; status: number; error: string } {
  const cleanId = (targetId || '').trim();
  if (!SLUG_PATTERN.test(cleanId)) {
    return { ok: false, status: 400, error: 'Invalid department ID.' };
  }
  if (!isPlainRecord(input)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_BODY_KEYS.has(key) || key === 'id') {
      return { ok: false, status: 400, error: `Unsupported field: ${key}.` };
    }
  }

  const existing = readDepartments();
  const index = existing.findIndex((dept) => dept.id === cleanId);
  if (index === -1) {
    return { ok: false, status: 404, error: 'Department not found.' };
  }
  const current = existing[index];

  const name = input.name !== undefined ? (sanitizeOptionalText(input.name, 80) ?? '') : current.name;
  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Department name must be between 2 and 80 characters.' };
  }
  if (existing.some((dept, idx) => idx !== index && dept.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, status: 409, error: `Another department named '${name}' already exists.` };
  }

  const shortName =
    input.shortName !== undefined
      ? (sanitizeOptionalText(input.shortName, 40) || name.slice(0, 40))
      : current.shortName;

  let code = current.code;
  if (input.code !== undefined) {
    const rawCode = (sanitizeOptionalText(input.code, 20) ?? '').toUpperCase();
    if (!CODE_PATTERN.test(rawCode)) {
      return { ok: false, status: 400, error: 'Department code must use 2–20 letters, numbers, underscores, or hyphens.' };
    }
    code = rawCode;
  }

  const description =
    input.description !== undefined ? (sanitizeOptionalText(input.description, 300) ?? '') : current.description;
  const leadName =
    input.leadName !== undefined ? (sanitizeOptionalText(input.leadName, 80) ?? '') : current.leadName;
  const focusLabel =
    input.focusLabel !== undefined ? (sanitizeOptionalText(input.focusLabel, 100) ?? '') : current.focusLabel;

  let active = current.active;
  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') {
      return { ok: false, status: 400, error: 'Active status must be a boolean.' };
    }
    active = input.active;
  }

  if (current.active && !active) {
    const activeCount = existing.filter((dept) => dept.active).length;
    if (activeCount <= 1) {
      return { ok: false, status: 400, error: 'At least one department must remain active.' };
    }
  }

  const updated: ConfiguredDepartment = {
    ...current,
    name,
    shortName,
    code,
    description,
    leadName,
    focusLabel,
    active,
    updatedAt: new Date().toISOString(),
  };

  const next = [...existing];
  next[index] = updated;
  saveDepartments(next);
  return { ok: true, department: updated, previous: current };
}

export async function deleteDepartmentRecord(
  targetId: string,
  listUsers: () => Promise<DepartmentDirectoryUserRef[]>,
): Promise<{ ok: true; deleted: ConfiguredDepartment } | { ok: false; status: number; error: string }> {
  const cleanId = (targetId || '').trim();
  if (!SLUG_PATTERN.test(cleanId)) {
    return { ok: false, status: 400, error: 'Invalid department ID.' };
  }
  const existing = readDepartments();
  const index = existing.findIndex((dept) => dept.id === cleanId);
  if (index === -1) {
    return { ok: false, status: 404, error: 'Department not found.' };
  }
  if (existing.length <= 1) {
    return { ok: false, status: 400, error: 'Cannot delete the last remaining department.' };
  }

  const users = await listUsers();
  const assignedCount = countUsersPerDepartment(users).get(cleanId) ?? 0;
  if (assignedCount > 0) {
    return {
      ok: false,
      status: 409,
      error: `Cannot delete '${existing[index].name}' because ${assignedCount} user${assignedCount === 1 ? ' is' : 's are'} assigned to it. Reassign those users or deactivate the department instead.`,
    };
  }

  const target = existing[index];
  const remaining = existing.filter((dept) => dept.id !== cleanId);
  if (remaining.filter((dept) => dept.active).length === 0) {
    return { ok: false, status: 400, error: 'At least one active department must remain.' };
  }
  saveDepartments(remaining);
  return { ok: true, deleted: target };
}

export function registerDepartmentDirectory(app: Express, deps: DepartmentRouteDeps): void {
  // Public endpoint for Sign-Up and First-Time Department Selection (safe non-sensitive fields only)
  app.get('/api/departments', (_req, res) => {
    res.json({
      departments: getActiveDepartments().map((dept) => ({
        id: dept.id,
        name: dept.name,
        shortName: dept.shortName,
        code: dept.code,
        description: dept.description,
        focusLabel: dept.focusLabel,
      })),
    });
  });

  app.get('/api/admin/departments', deps.auth, deps.requireAdmin, async (_req, res) => {
    try {
      const [departments, users] = await Promise.all([
        Promise.resolve(readDepartments()),
        deps.listUsers(),
      ]);
      const counts = countUsersPerDepartment(users);
      res.json({
        departments: departments.map((dept) => ({
          ...dept,
          userCount: counts.get(dept.id) ?? 0,
        })),
      });
    } catch (err) {
      console.error('Failed to load departments:', err);
      res.status(500).json({ error: 'Unable to load departments.' });
    }
  });

  app.post('/api/admin/departments', deps.auth, deps.requireAdmin, async (req, res) => {
    const actor = (req as RequestWithAuth).authContext;
    if (!actor?.active) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    const result = createDepartmentRecord(req.body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await deps.recordAudit({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      category: 'ADMIN',
      action: 'DEPARTMENT_CREATED',
      outcome: 'SUCCESS',
      path: '/api/admin/departments',
      resourceId: result.department.id,
      branchId: result.department.id,
      detail: `Created department '${result.department.name}' (${result.department.code}).`,
      metadata: {
        departmentId: result.department.id,
        departmentCode: result.department.code,
        active: result.department.active,
      },
    });
    res.status(201).json({ department: { ...result.department, userCount: 0 } });
  });

  app.put('/api/admin/departments/:id', deps.auth, deps.requireAdmin, async (req, res) => {
    const actor = (req as RequestWithAuth).authContext;
    if (!actor?.active) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    const result = updateDepartmentRecord(String(req.params.id || ''), req.body);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const users = await deps.listUsers();
    const userCount = countUsersPerDepartment(users).get(result.department.id) ?? 0;
    await deps.recordAudit({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      category: 'ADMIN',
      action: 'DEPARTMENT_UPDATED',
      outcome: 'SUCCESS',
      path: `/api/admin/departments/${result.department.id}`,
      resourceId: result.department.id,
      branchId: result.department.id,
      detail: `Updated department '${result.previous.name}' -> '${result.department.name}' (active=${result.department.active}).`,
      metadata: {
        departmentId: result.department.id,
        departmentCode: result.department.code,
        active: result.department.active,
      },
    });
    res.json({ department: { ...result.department, userCount } });
  });

  app.delete('/api/admin/departments/:id', deps.auth, deps.requireAdmin, async (req, res) => {
    const actor = (req as RequestWithAuth).authContext;
    if (!actor?.active) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    const result = await deleteDepartmentRecord(String(req.params.id || ''), deps.listUsers);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await deps.recordAudit({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      category: 'ADMIN',
      action: 'DEPARTMENT_DELETED',
      outcome: 'SUCCESS',
      path: `/api/admin/departments/${result.deleted.id}`,
      resourceId: result.deleted.id,
      branchId: result.deleted.id,
      detail: `Deleted department '${result.deleted.name}' (${result.deleted.code}).`,
      metadata: {
        departmentId: result.deleted.id,
        departmentCode: result.deleted.code,
      },
    });
    res.json({ deletedId: result.deleted.id });
  });
}
