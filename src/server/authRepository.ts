import fs from 'node:fs';
import path from 'node:path';
import {
  EnterpriseRole,
  type AmuGroup,
  type AuditEventCategory,
  type AuditEventOutcome,
} from '../types/enterprise.ts';
import { cloneAmuGroup, getDefaultBuiltInAmuGroups } from './amuGroups.ts';

export interface ServerUserAssignment {
  uid: string;
  email: string;
  displayName: string;
  role: EnterpriseRole;
  groupIds?: string[];
  invitedPending?: boolean;
  branchId: string;
  allowedBranchIds?: string[];
  departmentSelected?: boolean;
  active: boolean;
  provisioned?: boolean;
  version?: number;
  updatedAt: string;
  updatedByUid?: string;
  lastChangeReason?: string;
}

export interface ServerAuthAuditEvent {
  id: string;
  timestamp: string;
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
}

export class AuthPersistenceUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'AuthPersistenceUnavailableError';
  }
}

export class AuthBootstrapConflictError extends Error {
  readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'AuthBootstrapConflictError';
  }
}

export type AuthStoreBackendKind =
  | 'postgres'
  | 'firestore-admin'
  | 'file-store'
  | 'memory-test'
  | 'unconfigured-fail-closed';

export interface AuthDirectoryRepository {
  getUserByUid(uid: string): Promise<ServerUserAssignment | null>;
  getUserByEmail?(email: string): Promise<ServerUserAssignment | null>;
  deleteUserByUid?(uid: string): Promise<void>;
  listUsers(limit?: number): Promise<ServerUserAssignment[]>;
  saveUserAssignment(record: ServerUserAssignment): Promise<void>;
  updateUserAssignment(
    uid: string,
    mutator: (existing: ServerUserAssignment | null) => ServerUserAssignment,
  ): Promise<{ previous: ServerUserAssignment | null; current: ServerUserAssignment }>;
  bootstrapFirstAdmin(
    uid: string,
    builder: (existing: ServerUserAssignment | null) => ServerUserAssignment,
  ): Promise<ServerUserAssignment>;
  hasSystemAdmin(): Promise<boolean>;
}

export interface AmuGroupRepository {
  listGroups(): Promise<AmuGroup[]>;
  getGroupById(id: string): Promise<AmuGroup | null>;
  saveGroup(group: AmuGroup): Promise<AmuGroup>;
}

export interface SecurityAuditRepository {
  appendEvent(event: ServerAuthAuditEvent): Promise<void>;
  queryEvents(options?: {
    limit?: number;
    actorUid?: string;
    targetUid?: string;
    category?: AuditEventCategory;
    branchId?: string;
  }): Promise<ServerAuthAuditEvent[]>;
}

export interface AuthPersistenceBundle {
  backend: AuthStoreBackendKind;
  durable: boolean;
  readinessError?: string;
  users: AuthDirectoryRepository;
  audits: SecurityAuditRepository;
  groups?: AmuGroupRepository;
  syncGroups?: {
    listGroups(): AmuGroup[];
    getGroupById(id: string): AmuGroup | null;
    saveGroup(group: AmuGroup): AmuGroup;
    clear(): void;
  };
  syncUsers?: {
    getUserByUid(uid: string): ServerUserAssignment | null;
    listUsers(): ServerUserAssignment[];
    saveUserAssignment(record: ServerUserAssignment): void;
    hasSystemAdmin(): boolean;
    clear(): void;
  };
  syncAudits?: {
    appendEvent(event: ServerAuthAuditEvent): void;
    queryEvents(): ServerAuthAuditEvent[];
    clear(): void;
  };
}

export function sanitizeAuditDetailText(raw: string): string {
  let clean = String(raw || '');
  clean = clean.replace(/(Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]+/gi, '$1 [REDACTED]');
  clean = clean.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_JWT]');
  clean = clean.replace(
    /(session_id|api[_-]?key|password|secret|token|bootstrap[_-]?secret)=([^\s&;]+)/gi,
    '$1=[REDACTED]',
  );
  return clean.slice(0, 400);
}

export function sanitizeAuditEvent(event: ServerAuthAuditEvent): ServerAuthAuditEvent {
  const cleanMeta: Record<string, string | number | boolean> = {};
  if (event.metadata) {
    for (const [k, v] of Object.entries(event.metadata)) {
      if (
        /password|secret|token|api[_-]?key|authorization|bootstrap[_-]?secret/i.test(k) ||
        (typeof v === 'string' && /Bearer\s+|eyJ[A-Za-z0-9_-]+\./i.test(v))
      ) {
        continue;
      }
      if (typeof v === 'string') {
        cleanMeta[k] = sanitizeAuditDetailText(v).slice(0, 160);
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        cleanMeta[k] = v;
      }
    }
  }

  return {
    ...event,
    detail: sanitizeAuditDetailText(event.detail),
    ...(Object.keys(cleanMeta).length > 0 ? { metadata: cleanMeta } : {}),
  };
}

function cloneRecord(rec: ServerUserAssignment): ServerUserAssignment {
  return {
    ...rec,
    ...(rec.groupIds ? { groupIds: [...rec.groupIds] } : {}),
    ...(rec.allowedBranchIds ? { allowedBranchIds: [...rec.allowedBranchIds] } : {}),
  };
}

function seedGroupMap(): Map<string, AmuGroup> {
  const m = new Map<string, AmuGroup>();
  for (const g of getDefaultBuiltInAmuGroups()) {
    m.set(g.id, cloneAmuGroup(g));
  }
  return m;
}

export class InMemoryAuthPersistence implements AuthPersistenceBundle {
  readonly backend = 'memory-test' as const;
  readonly durable = false;
  private readonly userMap = new Map<string, ServerUserAssignment>();
  private readonly groupMap = seedGroupMap();
  private readonly auditList: ServerAuthAuditEvent[] = [];
  private bootstrapLocked = false;

  readonly users: AuthDirectoryRepository = {
    getUserByUid: async (uid) => {
      const rec = this.userMap.get(uid);
      return rec ? cloneRecord(rec) : null;
    },
    getUserByEmail: async (email) => {
      const clean = email.trim().toLowerCase();
      for (const rec of this.userMap.values()) {
        if (rec.email.trim().toLowerCase() === clean) return cloneRecord(rec);
      }
      return null;
    },
    deleteUserByUid: async (uid) => {
      this.userMap.delete(uid);
    },
    listUsers: async (limit = 200) =>
      Array.from(this.userMap.values()).slice(0, limit).map(cloneRecord),
    saveUserAssignment: async (record) => {
      const prev = this.userMap.get(record.uid);
      this.userMap.set(record.uid, {
        ...cloneRecord(record),
        version: (prev?.version ?? 0) + 1,
      });
    },
    updateUserAssignment: async (uid, mutator) => {
      const prev = this.userMap.get(uid) ? cloneRecord(this.userMap.get(uid)!) : null;
      const next = mutator(prev);
      const versioned: ServerUserAssignment = {
        ...cloneRecord(next),
        version: (prev?.version ?? 0) + 1,
      };
      this.userMap.set(uid, versioned);
      return { previous: prev, current: cloneRecord(versioned) };
    },
    bootstrapFirstAdmin: async (uid, builder) => {
      const hasAdmin =
        this.bootstrapLocked ||
        Array.from(this.userMap.values()).some(
          (u) => u.role === EnterpriseRole.SYSTEM_ADMIN && u.active,
        );
      if (hasAdmin) {
        throw new AuthBootstrapConflictError(
          'Conflict: System Administrator already initialized. Bootstrap endpoint is locked.',
        );
      }
      const prev = this.userMap.get(uid) ? cloneRecord(this.userMap.get(uid)!) : null;
      const next = builder(prev);
      const versioned: ServerUserAssignment = {
        ...cloneRecord(next),
        version: (prev?.version ?? 0) + 1,
      };
      this.bootstrapLocked = true;
      this.userMap.set(versioned.uid, versioned);
      return cloneRecord(versioned);
    },
    hasSystemAdmin: async () =>
      this.bootstrapLocked ||
      Array.from(this.userMap.values()).some(
        (u) => u.role === EnterpriseRole.SYSTEM_ADMIN && u.active,
      ),
  };

  readonly audits: SecurityAuditRepository = {
    appendEvent: async (event) => {
      this.syncAudits.appendEvent(event);
    },
    queryEvents: async (options = {}) => {
      const maxRows = Math.max(1, Math.min(500, options.limit ?? 150));
      let items = [...this.auditList];
      if (options.actorUid) items = items.filter((e) => e.actorUid === options.actorUid);
      if (options.targetUid) items = items.filter((e) => e.targetUid === options.targetUid);
      if (options.category) items = items.filter((e) => e.category === options.category);
      if (options.branchId) items = items.filter((e) => e.branchId === options.branchId);
      return items.slice(-maxRows).reverse();
    },
  };

  readonly syncUsers = {
    getUserByUid: (uid: string) => {
      const rec = this.userMap.get(uid);
      return rec ? cloneRecord(rec) : null;
    },
    listUsers: () => Array.from(this.userMap.values()).map(cloneRecord),
    saveUserAssignment: (record: ServerUserAssignment) => {
      const prev = this.userMap.get(record.uid);
      this.userMap.set(record.uid, {
        ...cloneRecord(record),
        version: (prev?.version ?? 0) + 1,
      });
    },
    hasSystemAdmin: () =>
      this.bootstrapLocked ||
      Array.from(this.userMap.values()).some(
        (u) => u.role === EnterpriseRole.SYSTEM_ADMIN && u.active,
      ),
    clear: () => {
      this.userMap.clear();
      this.bootstrapLocked = false;
    },
  };

  readonly groups: AmuGroupRepository = {
    listGroups: async () => this.syncGroups.listGroups(),
    getGroupById: async (id) => this.syncGroups.getGroupById(id),
    saveGroup: async (group) => this.syncGroups.saveGroup(group),
  };

  readonly syncGroups = {
    listGroups: () => Array.from(this.groupMap.values()).map(cloneAmuGroup),
    getGroupById: (id: string) => {
      const g = this.groupMap.get(id);
      return g ? cloneAmuGroup(g) : null;
    },
    saveGroup: (group: AmuGroup) => {
      const saved = cloneAmuGroup(group);
      this.groupMap.set(saved.id, saved);
      return cloneAmuGroup(saved);
    },
    clear: () => {
      this.groupMap.clear();
      for (const g of getDefaultBuiltInAmuGroups()) {
        this.groupMap.set(g.id, cloneAmuGroup(g));
      }
    },
  };

  readonly syncAudits = {
    appendEvent: (event: ServerAuthAuditEvent) => {
      this.auditList.push(sanitizeAuditEvent(event));
      if (this.auditList.length > 2000) {
        this.auditList.shift();
      }
    },
    queryEvents: () => [...this.auditList],
    clear: () => {
      this.auditList.length = 0;
    },
  };
}

interface PersistedFileDirectoryState {
  bootstrapLocked: boolean;
  users: Record<string, ServerUserAssignment>;
}

function assertPathContained(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new AuthPersistenceUnavailableError(
      'Invalid auth storage path: resolved target escapes configured storage directory.',
    );
  }
  return resolvedTarget;
}

function validateSafeStoreDirectory(storeDir: string): string {
  const trimmed = String(storeDir || '').trim();
  if (!trimmed) {
    throw new AuthPersistenceUnavailableError('Authorization store directory path cannot be empty.');
  }
  const resolved = path.resolve(trimmed);
  const cwd = process.cwd();
  for (const forbiddenSubdir of ['public', 'dist']) {
    const forbiddenRoot = path.resolve(cwd, forbiddenSubdir);
    const rel = path.relative(forbiddenRoot, resolved);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new AuthPersistenceUnavailableError(
        `Authorization store directory cannot reside inside web-served '${forbiddenSubdir}/' directory.`,
      );
    }
  }
  return resolved;
}

/**
 * Controlled local / single-node durable file-backed storage.
 * Not for multi-instance production deployments; future PostgreSQL adapters
 * must implement the same AuthDirectoryRepository & SecurityAuditRepository contracts.
 */
export class FileBackedAuthPersistence implements AuthPersistenceBundle {
  readonly backend = 'file-store' as const;
  readonly durable = true;
  private readonly dirPath: string;
  private readonly usersFilePath: string;
  private readonly groupsFilePath: string;
  private readonly auditFilePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(storeDir: string) {
    this.dirPath = validateSafeStoreDirectory(storeDir);
    this.usersFilePath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, 'auth-directory.json'),
    );
    this.groupsFilePath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, 'amu-groups.json'),
    );
    this.auditFilePath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, 'security-audit.ndjson'),
    );
  }

  private withWriteLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dirPath)) {
      fs.mkdirSync(this.dirPath, { recursive: true, mode: 0o700 });
    }
  }

  private readDirectoryState(): PersistedFileDirectoryState {
    if (!fs.existsSync(this.usersFilePath)) {
      return { bootstrapLocked: false, users: {} };
    }
    const raw = fs.readFileSync(this.usersFilePath, 'utf8').trim();
    if (!raw) return { bootstrapLocked: false, users: {} };
    const parsed = JSON.parse(raw) as
      | PersistedFileDirectoryState
      | Record<string, ServerUserAssignment>;

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'users' in parsed &&
      typeof (parsed as PersistedFileDirectoryState).users === 'object'
    ) {
      const state = parsed as PersistedFileDirectoryState;
      return {
        bootstrapLocked: Boolean(state.bootstrapLocked),
        users: state.users ?? {},
      };
    }

    // Legacy map format compatibility
    return {
      bootstrapLocked: Object.values(parsed as Record<string, ServerUserAssignment>).some(
        (u) => u?.role === EnterpriseRole.SYSTEM_ADMIN && u?.active,
      ),
      users: parsed as Record<string, ServerUserAssignment>,
    };
  }

  private writeDirectoryState(state: PersistedFileDirectoryState): void {
    this.ensureDir();
    const tmpPath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, `auth-directory.${process.pid}.${Date.now()}.tmp`),
    );
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.usersFilePath);
    try {
      fs.chmodSync(this.usersFilePath, 0o600);
    } catch {
      // Windows NTFS ignores POSIX chmod; ACLs remain user-scoped
    }
  }

  private readAuditList(): ServerAuthAuditEvent[] {
    if (!fs.existsSync(this.auditFilePath)) {
      return [];
    }
    const raw = fs.readFileSync(this.auditFilePath, 'utf8');
    const events: ServerAuthAuditEvent[] = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        events.push(JSON.parse(trimmed) as ServerAuthAuditEvent);
      } catch {
        // Ignore truncated partial tail line
      }
    }
    return events;
  }

  private readGroupsState(): Record<string, AmuGroup> {
    const map: Record<string, AmuGroup> = {};
    for (const def of getDefaultBuiltInAmuGroups()) {
      map[def.id] = cloneAmuGroup(def);
    }
    if (!fs.existsSync(this.groupsFilePath)) {
      return map;
    }
    try {
      const raw = fs.readFileSync(this.groupsFilePath, 'utf8').trim();
      if (!raw) return map;
      const parsed = JSON.parse(raw) as Record<string, AmuGroup>;
      if (parsed && typeof parsed === 'object') {
        for (const [id, group] of Object.entries(parsed)) {
          if (group && typeof group === 'object') {
            map[id] = cloneAmuGroup(group);
          }
        }
      }
    } catch {
      // Preserve defaults if file is empty or unreadable
    }
    return map;
  }

  private writeGroupsState(groups: Record<string, AmuGroup>): void {
    this.ensureDir();
    const tmpPath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, `amu-groups.${process.pid}.${Date.now()}.tmp`),
    );
    fs.writeFileSync(tmpPath, JSON.stringify(groups, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.groupsFilePath);
    try {
      fs.chmodSync(this.groupsFilePath, 0o600);
    } catch {
      // Windows NTFS ignores POSIX chmod
    }
  }

  readonly users: AuthDirectoryRepository = {
    getUserByUid: async (uid) => this.syncUsers.getUserByUid(uid),
    getUserByEmail: async (email) => {
      const clean = email.trim().toLowerCase();
      for (const rec of this.syncUsers.listUsers()) {
        if (rec.email.trim().toLowerCase() === clean) return rec;
      }
      return null;
    },
    deleteUserByUid: async (uid) =>
      this.withWriteLock(() => {
        const state = this.readDirectoryState();
        if (uid in state.users) {
          delete state.users[uid];
          this.writeDirectoryState(state);
        }
      }),
    listUsers: async (limit = 200) => this.syncUsers.listUsers().slice(0, limit),
    saveUserAssignment: async (record) =>
      this.withWriteLock(() => {
        this.syncUsers.saveUserAssignment(record);
      }),
    updateUserAssignment: async (uid, mutator) =>
      this.withWriteLock(() => {
        const state = this.readDirectoryState();
        const prev = state.users[uid] ? cloneRecord(state.users[uid]) : null;
        const next = mutator(prev);
        const versioned: ServerUserAssignment = {
          ...cloneRecord(next),
          version: (prev?.version ?? 0) + 1,
        };
        state.users[uid] = versioned;
        this.writeDirectoryState(state);
        return { previous: prev, current: cloneRecord(versioned) };
      }),
    bootstrapFirstAdmin: async (uid, builder) =>
      this.withWriteLock(() => {
        const state = this.readDirectoryState();
        const hasAdmin =
          state.bootstrapLocked ||
          Object.values(state.users).some(
            (u) => u.role === EnterpriseRole.SYSTEM_ADMIN && u.active,
          );
        if (hasAdmin) {
          throw new AuthBootstrapConflictError(
            'Conflict: System Administrator already initialized. Bootstrap endpoint is locked.',
          );
        }
        const prev = state.users[uid] ? cloneRecord(state.users[uid]) : null;
        const next = builder(prev);
        const versioned: ServerUserAssignment = {
          ...cloneRecord(next),
          version: (prev?.version ?? 0) + 1,
        };
        state.bootstrapLocked = true;
        state.users[versioned.uid] = versioned;
        this.writeDirectoryState(state);
        return cloneRecord(versioned);
      }),
    hasSystemAdmin: async () => this.syncUsers.hasSystemAdmin(),
  };

  readonly audits: SecurityAuditRepository = {
    appendEvent: async (event) =>
      this.withWriteLock(() => {
        this.syncAudits.appendEvent(event);
      }),
    queryEvents: async (options = {}) => {
      const maxRows = Math.max(1, Math.min(500, options.limit ?? 150));
      let items = this.readAuditList();
      if (options.actorUid) items = items.filter((e) => e.actorUid === options.actorUid);
      if (options.targetUid) items = items.filter((e) => e.targetUid === options.targetUid);
      if (options.category) items = items.filter((e) => e.category === options.category);
      if (options.branchId) items = items.filter((e) => e.branchId === options.branchId);
      return items.slice(-maxRows).reverse();
    },
  };

  readonly syncUsers = {
    getUserByUid: (uid: string) => {
      const rec = this.readDirectoryState().users[uid];
      return rec ? cloneRecord(rec) : null;
    },
    listUsers: () => Object.values(this.readDirectoryState().users).map(cloneRecord),
    saveUserAssignment: (record: ServerUserAssignment) => {
      const state = this.readDirectoryState();
      const prev = state.users[record.uid];
      state.users[record.uid] = {
        ...cloneRecord(record),
        version: (prev?.version ?? 0) + 1,
      };
      this.writeDirectoryState(state);
    },
    hasSystemAdmin: () => {
      const state = this.readDirectoryState();
      return (
        state.bootstrapLocked ||
        Object.values(state.users).some(
          (u) => u.role === EnterpriseRole.SYSTEM_ADMIN && u.active,
        )
      );
    },
    clear: () => {
      if (fs.existsSync(this.usersFilePath)) fs.unlinkSync(this.usersFilePath);
    },
  };

  readonly groups: AmuGroupRepository = {
    listGroups: async () => this.syncGroups.listGroups(),
    getGroupById: async (id) => this.syncGroups.getGroupById(id),
    saveGroup: async (group) =>
      this.withWriteLock(() => this.syncGroups.saveGroup(group)),
  };

  readonly syncGroups = {
    listGroups: () => Object.values(this.readGroupsState()).map(cloneAmuGroup),
    getGroupById: (id: string) => {
      const g = this.readGroupsState()[id];
      return g ? cloneAmuGroup(g) : null;
    },
    saveGroup: (group: AmuGroup) => {
      const state = this.readGroupsState();
      const saved = cloneAmuGroup(group);
      state[saved.id] = saved;
      this.writeGroupsState(state);
      return cloneAmuGroup(saved);
    },
    clear: () => {
      if (fs.existsSync(this.groupsFilePath)) fs.unlinkSync(this.groupsFilePath);
    },
  };

  readonly syncAudits = {
    appendEvent: (event: ServerAuthAuditEvent) => {
      this.ensureDir();
      const clean = sanitizeAuditEvent(event);
      fs.appendFileSync(this.auditFilePath, `${JSON.stringify(clean)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
    },
    queryEvents: () => this.readAuditList(),
    clear: () => {
      if (fs.existsSync(this.auditFilePath)) fs.unlinkSync(this.auditFilePath);
    },
  };
}

export class UnconfiguredFailClosedAuthPersistence implements AuthPersistenceBundle {
  readonly backend = 'unconfigured-fail-closed' as const;
  readonly durable = false;
  readonly readinessError: string;

  constructor(reason: string) {
    this.readinessError = reason;
  }

  private fail(): never {
    throw new AuthPersistenceUnavailableError(this.readinessError);
  }

  readonly users: AuthDirectoryRepository = {
    getUserByUid: async () => this.fail(),
    listUsers: async () => this.fail(),
    saveUserAssignment: async () => this.fail(),
    updateUserAssignment: async () => this.fail(),
    bootstrapFirstAdmin: async () => this.fail(),
    hasSystemAdmin: async () => this.fail(),
  };

  readonly audits: SecurityAuditRepository = {
    appendEvent: async () => this.fail(),
    queryEvents: async () => this.fail(),
  };
}
