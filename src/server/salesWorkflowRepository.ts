import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeDepartmentId } from '../lib/departments.ts';
import type {
  AmuQuotationDraft,
  Customer,
  CustomerDuplicateMatch,
  CustomerIntakeRecord,
  CustomerInteractionRecord,
  RetentionPolicyConfig,
  RolePermissions,
  SavedOpportunityRecord,
  SolutionComplianceAssessment,
} from '../types/enterprise.js';

export const DEFAULT_RETENTION_POLICY: RetentionPolicyConfig = {
  draftInactivityDays: 90,
  archivedDraftRetentionDays: 365,
  defaultAction: 'archive',
  preserveApprovedAssessments: true,
  preserveAuditHistory: true,
  preserveOdooLinkedRecords: true,
};

export interface RetentionPolicyRepository {
  getRetentionPolicy(): Promise<RetentionPolicyConfig>;
  saveRetentionPolicy(policy: RetentionPolicyConfig): Promise<RetentionPolicyConfig>;
}

export interface CustomerIntakeRepository {
  listIntakes(): Promise<CustomerIntakeRecord[]>;
  getIntakeById(id: string): Promise<CustomerIntakeRecord | null>;
  saveIntake(intake: CustomerIntakeRecord): Promise<CustomerIntakeRecord>;
  deleteIntake(id: string): Promise<boolean>;
}

export interface CustomerInteractionRepository {
  listInteractions(filter?: {
    customerId?: string;
    intakeId?: string;
  }): Promise<CustomerInteractionRecord[]>;
  getInteractionById(id: string): Promise<CustomerInteractionRecord | null>;
  saveInteraction(record: CustomerInteractionRecord): Promise<CustomerInteractionRecord>;
  deleteInteraction(id: string): Promise<boolean>;
}

export interface QuotationDraftRepository {
  listDrafts(): Promise<AmuQuotationDraft[]>;
  getDraftById(id: string): Promise<AmuQuotationDraft | null>;
  saveDraft(draft: AmuQuotationDraft): Promise<AmuQuotationDraft>;
  deleteDraft(id: string): Promise<boolean>;
}

export interface ComplianceAssessmentRepository {
  listAssessments(filter?: {
    solutionId?: string;
    linkedCustomerId?: string;
    productId?: string;
  }): Promise<SolutionComplianceAssessment[]>;
  getAssessmentById(id: string): Promise<SolutionComplianceAssessment | null>;
  saveAssessment(assessment: SolutionComplianceAssessment): Promise<SolutionComplianceAssessment>;
  deleteAssessment(id: string): Promise<boolean>;
}

export interface SavedOpportunityRepository {
  listOpportunities(filter?: {
    internalStatus?: SavedOpportunityRecord['internalStatus'];
    branchId?: string;
    ownerUid?: string;
  }): Promise<SavedOpportunityRecord[]>;
  getOpportunityById(id: string): Promise<SavedOpportunityRecord | null>;
  saveOpportunity(record: SavedOpportunityRecord): Promise<SavedOpportunityRecord>;
  deleteOpportunity(id: string): Promise<boolean>;
}

export interface SalesWorkflowPersistenceBundle {
  readonly backend: 'postgres' | 'file-store' | 'memory';
  readonly durable: boolean;
  readonly nextDraftNumber?: () => Promise<string>;
  readonly intakes: CustomerIntakeRepository;
  readonly interactions: CustomerInteractionRepository;
  readonly drafts: QuotationDraftRepository;
  readonly complianceAssessments: ComplianceAssessmentRepository;
  readonly savedOpportunities: SavedOpportunityRepository;
  readonly retentionPolicy: RetentionPolicyRepository;
}

interface PersistedSalesWorkflowState {
  version: number;
  draftCounter: number;
  intakes: Record<string, CustomerIntakeRecord>;
  interactions: Record<string, CustomerInteractionRecord>;
  drafts: Record<string, AmuQuotationDraft>;
  complianceAssessments: Record<string, SolutionComplianceAssessment>;
  savedOpportunities: Record<string, SavedOpportunityRecord>;
  retentionPolicy?: RetentionPolicyConfig;
}

function validateSafeStoreDirectory(rawDir: string): string {
  const resolved = path.resolve(rawDir);
  if (!resolved || resolved === path.parse(resolved).root) {
    throw new Error('Workflow store directory must not be filesystem root.');
  }
  return resolved;
}

function assertPathContained(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Workflow store path traversal blocked.');
  }
  return resolvedTarget;
}

function emptyState(): PersistedSalesWorkflowState {
  return {
    version: 1,
    draftCounter: 100,
    intakes: {},
    interactions: {},
    drafts: {},
    complianceAssessments: {},
    savedOpportunities: {},
    retentionPolicy: { ...DEFAULT_RETENTION_POLICY },
  };
}

/**
 * Database-agnostic, durable JSON file persistence for AMU customer intakes,
 * interaction history, and advisory quotation drafts.
 * Mirrors FileBackedAuthPersistence (atomic temp rename, 0o600 permissions,
 * serialized write queue, respects AMU_AUTH_STORE_DIR).
 */
export class FileBackedSalesWorkflowPersistence implements SalesWorkflowPersistenceBundle {
  readonly backend = 'file-store' as const;
  readonly durable = true;
  private readonly dirPath: string;
  private readonly filePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(storeDir: string) {
    this.dirPath = validateSafeStoreDirectory(storeDir);
    this.filePath = assertPathContained(
      this.dirPath,
      path.join(this.dirPath, 'sales-workflows.json'),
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

  private readState(): PersistedSalesWorkflowState {
    if (!fs.existsSync(this.filePath)) {
      return emptyState();
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8').trim();
      if (!raw) return emptyState();
      const parsed = JSON.parse(raw) as Partial<PersistedSalesWorkflowState>;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        draftCounter: typeof parsed.draftCounter === 'number' ? parsed.draftCounter : 100,
        intakes: parsed.intakes && typeof parsed.intakes === 'object' ? parsed.intakes : {},
        interactions:
          parsed.interactions && typeof parsed.interactions === 'object' ? parsed.interactions : {},
        drafts: parsed.drafts && typeof parsed.drafts === 'object' ? parsed.drafts : {},
        complianceAssessments:
          parsed.complianceAssessments && typeof parsed.complianceAssessments === 'object'
            ? parsed.complianceAssessments
            : {},
        savedOpportunities:
          parsed.savedOpportunities && typeof parsed.savedOpportunities === 'object'
            ? parsed.savedOpportunities
            : {},
        retentionPolicy:
          parsed.retentionPolicy && typeof parsed.retentionPolicy === 'object'
            ? {
                ...DEFAULT_RETENTION_POLICY,
                ...parsed.retentionPolicy,
                preserveApprovedAssessments: true,
                preserveAuditHistory: true,
                preserveOdooLinkedRecords: true,
              }
            : { ...DEFAULT_RETENTION_POLICY },
      };
    } catch {
      return emptyState();
    }
  }

  private writeState(state: PersistedSalesWorkflowState): void {
    this.ensureDir();
    const tmpPath = assertPathContained(
      this.dirPath,
      path.join(
        this.dirPath,
        `sales-workflows.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`,
      ),
    );
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Windows NTFS ignores POSIX chmod
    }
  }

  async nextDraftNumber(): Promise<string> {
    return this.withWriteLock(() => {
      const state = this.readState();
      state.draftCounter = (state.draftCounter || 100) + 1;
      const num = `AMU-DRF-${state.draftCounter}`;
      this.writeState(state);
      return num;
    });
  }

  readonly intakes: CustomerIntakeRepository = {
    listIntakes: async () => {
      const state = this.readState();
      return Object.values(state.intakes)
        .map((r) => ({ ...r }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getIntakeById: async (id) => {
      const state = this.readState();
      const found = state.intakes[id];
      return found ? { ...found } : null;
    },
    saveIntake: async (intake) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        state.intakes[intake.id] = { ...intake };
        this.writeState(state);
        return { ...intake };
      });
    },
    deleteIntake: async (id) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        if (!state.intakes[id]) return false;
        delete state.intakes[id];
        this.writeState(state);
        return true;
      });
    },
  };

  readonly interactions: CustomerInteractionRepository = {
    listInteractions: async (filter) => {
      const state = this.readState();
      return Object.values(state.interactions)
        .filter((rec) => {
          if (filter?.customerId && rec.customerId !== filter.customerId) return false;
          if (filter?.intakeId && rec.intakeId !== filter.intakeId) return false;
          return true;
        })
        .map((r) => ({ ...r }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    getInteractionById: async (id) => {
      const state = this.readState();
      const found = state.interactions[id];
      return found ? { ...found } : null;
    },
    saveInteraction: async (record) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        state.interactions[record.id] = { ...record };
        this.writeState(state);
        return { ...record };
      });
    },
    deleteInteraction: async (id) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        if (!state.interactions[id]) return false;
        delete state.interactions[id];
        this.writeState(state);
        return true;
      });
    },
  };

  readonly drafts: QuotationDraftRepository = {
    listDrafts: async () => {
      const state = this.readState();
      return Object.values(state.drafts)
        .map((d) => ({ ...d, lines: d.lines.map((l) => ({ ...l })) }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getDraftById: async (id) => {
      const state = this.readState();
      const found = state.drafts[id];
      return found ? { ...found, lines: found.lines.map((l) => ({ ...l })) } : null;
    },
    saveDraft: async (draft) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        state.drafts[draft.id] = { ...draft, lines: draft.lines.map((l) => ({ ...l })) };
        this.writeState(state);
        return { ...draft, lines: draft.lines.map((l) => ({ ...l })) };
      });
    },
    deleteDraft: async (id) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        if (!state.drafts[id]) return false;
        delete state.drafts[id];
        this.writeState(state);
        return true;
      });
    },
  };

  readonly complianceAssessments: ComplianceAssessmentRepository = {
    listAssessments: async (filter) => {
      const state = this.readState();
      return Object.values(state.complianceAssessments)
        .filter((a) => {
          if (filter?.solutionId && a.solutionId !== filter.solutionId) return false;
          if (filter?.linkedCustomerId && a.linkedCustomerId !== filter.linkedCustomerId) {
            return false;
          }
          if (filter?.productId && !a.productIds.includes(filter.productId)) return false;
          return true;
        })
        .map((a) => ({ ...a, matrixRows: a.matrixRows.map((r) => ({ ...r })) }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getAssessmentById: async (id) => {
      const state = this.readState();
      const found = state.complianceAssessments[id];
      return found ? { ...found, matrixRows: found.matrixRows.map((r) => ({ ...r })) } : null;
    },
    saveAssessment: async (assessment) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        state.complianceAssessments[assessment.id] = {
          ...assessment,
          matrixRows: assessment.matrixRows.map((r) => ({ ...r })),
        };
        this.writeState(state);
        return { ...assessment, matrixRows: assessment.matrixRows.map((r) => ({ ...r })) };
      });
    },
    deleteAssessment: async (id) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        if (!state.complianceAssessments[id]) return false;
        delete state.complianceAssessments[id];
        this.writeState(state);
        return true;
      });
    },
  };

  readonly savedOpportunities: SavedOpportunityRepository = {
    listOpportunities: async (filter) => {
      const state = this.readState();
      return Object.values(state.savedOpportunities)
        .filter((o) => {
          if (filter?.internalStatus && o.internalStatus !== filter.internalStatus) return false;
          if (filter?.branchId && normalizeDepartmentId(o.branchId) !== normalizeDepartmentId(filter.branchId)) return false;
          if (filter?.ownerUid && o.assignedOwnerUid !== filter.ownerUid) return false;
          return true;
        })
        .map((o) => ({
          ...o,
          extractedRequirements: [...o.extractedRequirements],
          relevantProductMatches: o.relevantProductMatches.map((m) => ({ ...m })),
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getOpportunityById: async (id) => {
      const state = this.readState();
      const found = state.savedOpportunities[id];
      return found
        ? {
            ...found,
            extractedRequirements: [...found.extractedRequirements],
            relevantProductMatches: found.relevantProductMatches.map((m) => ({ ...m })),
          }
        : null;
    },
    saveOpportunity: async (record) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        state.savedOpportunities[record.id] = {
          ...record,
          extractedRequirements: [...record.extractedRequirements],
          relevantProductMatches: record.relevantProductMatches.map((m) => ({ ...m })),
        };
        this.writeState(state);
        return {
          ...record,
          extractedRequirements: [...record.extractedRequirements],
          relevantProductMatches: record.relevantProductMatches.map((m) => ({ ...m })),
        };
      });
    },
    deleteOpportunity: async (id) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        if (!state.savedOpportunities[id]) return false;
        delete state.savedOpportunities[id];
        this.writeState(state);
        return true;
      });
    },
  };

  readonly retentionPolicy: RetentionPolicyRepository = {
    getRetentionPolicy: async () => {
      const state = this.readState();
      return {
        ...DEFAULT_RETENTION_POLICY,
        ...(state.retentionPolicy ?? {}),
        preserveApprovedAssessments: true,
        preserveAuditHistory: true,
        preserveOdooLinkedRecords: true,
      };
    },
    saveRetentionPolicy: async (policy) => {
      return this.withWriteLock(() => {
        const state = this.readState();
        const sanitized: RetentionPolicyConfig = {
          draftInactivityDays: Math.min(730, Math.max(7, Math.round(policy.draftInactivityDays))),
          archivedDraftRetentionDays: Math.min(
            3650,
            Math.max(30, Math.round(policy.archivedDraftRetentionDays)),
          ),
          defaultAction: policy.defaultAction === 'manual-review' ? 'manual-review' : 'archive',
          preserveApprovedAssessments: true,
          preserveAuditHistory: true,
          preserveOdooLinkedRecords: true,
          updatedAt: policy.updatedAt || new Date().toISOString(),
          updatedByUid: policy.updatedByUid,
        };
        state.retentionPolicy = sanitized;
        this.writeState(state);
        return { ...sanitized };
      });
    },
  };
}

import { getSharedPostgresPool, isPostgresConfigured } from './db/postgresPool.ts';
import { PostgresSalesWorkflowPersistence } from './postgresSalesWorkflowAdapter.ts';

let singletonInstance: SalesWorkflowPersistenceBundle | null = null;
let draftNumberFallbackCounter = 100;

export function getSalesWorkflowPersistence(): SalesWorkflowPersistenceBundle {
  if (!singletonInstance) {
    const authStore = (process.env.AMU_AUTH_STORE || '').trim().toLowerCase();
    const workflowStore = (process.env.AMU_WORKFLOW_STORE || '').trim().toLowerCase();
    const usePostgres =
      workflowStore === 'postgres' ||
      (workflowStore !== 'file' &&
        workflowStore !== 'memory' &&
        authStore !== 'file' &&
        authStore !== 'memory-test' &&
        isPostgresConfigured(process.env));

    if (usePostgres && isPostgresConfigured(process.env)) {
      singletonInstance = new PostgresSalesWorkflowPersistence(
        getSharedPostgresPool(process.env),
      );
    } else {
      const storeDir =
        process.env.AMU_AUTH_STORE_DIR?.trim() ||
        path.resolve(process.cwd(), '.amu-server-data');
      singletonInstance = new FileBackedSalesWorkflowPersistence(storeDir);
    }
  }
  return singletonInstance;
}

export async function generateNextDraftNumber(): Promise<string> {
  const store = getSalesWorkflowPersistence();
  if (typeof store.nextDraftNumber === 'function') {
    return store.nextDraftNumber();
  }
  if (store instanceof FileBackedSalesWorkflowPersistence) {
    return store.nextDraftNumber();
  }
  draftNumberFallbackCounter += 1;
  return `AMU-DRF-${draftNumberFallbackCounter}`;
}

export function setSalesWorkflowPersistenceForTests(
  instance: SalesWorkflowPersistenceBundle | null,
): void {
  singletonInstance = instance;
}

export function normalizeMatchText(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .replace(/\b(plc|ltd|limited|inc|corp|corporation|co|llc|demo|the|ethiopia)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizePhoneDigits(raw: string | undefined): string {
  if (!raw) return '';
  return raw.replace(/\D/g, '');
}

function tokenizeName(normalized: string): Set<string> {
  return new Set(
    normalized
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 3),
  );
}

/**
 * Deterministic duplicate detection across authorized workspace customers
 * (Odoo 18 or synthetic demo) and existing AMU customer intakes.
 */
export function findCustomerDuplicates(
  input: {
    companyName: string;
    contactEmail?: string;
    contactPhone?: string;
    excludeIntakeId?: string;
  },
  workspaceCustomers: Customer[],
  existingIntakes: CustomerIntakeRecord[],
  isSynthetic: boolean,
): CustomerDuplicateMatch[] {
  const matches: CustomerDuplicateMatch[] = [];
  const normName = normalizeMatchText(input.companyName);
  const nameTokens = tokenizeName(normName);
  const normEmail = (input.contactEmail || '').trim().toLowerCase();
  const normPhone = normalizePhoneDigits(input.contactPhone);
  const phoneTail = normPhone.length >= 7 ? normPhone.slice(-8) : '';

  const evaluateMatch = (candidate: {
    source: CustomerDuplicateMatch['source'];
    id: string;
    name: string;
    branchId: string;
    email?: string;
    phone?: string;
    officialCode?: string;
  }): void => {
    const reasons: string[] = [];
    let highConfidence = false;

    const cEmail = (candidate.email || '').trim().toLowerCase();
    if (normEmail && cEmail && normEmail === cEmail) {
      reasons.push('Exact email match');
      highConfidence = true;
    }

    const cPhone = normalizePhoneDigits(candidate.phone);
    if (phoneTail && cPhone.length >= 7 && cPhone.slice(-8) === phoneTail) {
      reasons.push('Matching phone number');
      highConfidence = true;
    }

    const cNormName = normalizeMatchText(candidate.name);
    if (normName && cNormName) {
      if (normName === cNormName) {
        reasons.push('Exact company name match');
        highConfidence = true;
      } else if (
        normName.length >= 4 &&
        cNormName.length >= 4 &&
        (cNormName.includes(normName) || normName.includes(cNormName))
      ) {
        reasons.push('Similar company name');
      } else if (nameTokens.size > 0) {
        const cTokens = tokenizeName(cNormName);
        let overlap = 0;
        for (const t of nameTokens) {
          if (cTokens.has(t)) overlap += 1;
        }
        const ratio = overlap / Math.max(1, Math.min(nameTokens.size, cTokens.size));
        if (overlap >= 2 || (overlap === 1 && ratio >= 0.75 && nameTokens.size === 1)) {
          reasons.push(`Overlapping name keywords (${overlap})`);
        }
      }
    }

    if (reasons.length > 0) {
      matches.push({
        source: candidate.source,
        id: candidate.id,
        name: candidate.name,
        branchId: candidate.branchId,
        matchReason: reasons.join(' · '),
        confidence: highConfidence ? 'High' : 'Medium',
        officialCode: candidate.officialCode,
      });
    }
  };

  for (const cust of workspaceCustomers) {
    evaluateMatch({
      source: isSynthetic ? 'synthetic-customer' : 'odoo-customer',
      id: cust.id,
      name: cust.name,
      branchId: cust.branchId,
      email: cust.contactEmail,
      phone: cust.contactPhone,
      officialCode: isSynthetic ? undefined : cust.id,
    });
  }

  for (const intake of existingIntakes) {
    if (input.excludeIntakeId && intake.id === input.excludeIntakeId) continue;
    evaluateMatch({
      source: 'amu-intake',
      id: intake.id,
      name: intake.companyName,
      branchId: intake.branchId,
      email: intake.contactEmail,
      phone: intake.contactPhone,
      officialCode: intake.officialOdooCustomerId || undefined,
    });
  }

  return matches.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'High' ? -1 : 1;
    if (a.source !== b.source) return a.source === 'amu-intake' ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

export function redactIntakeForPermissions(
  intake: CustomerIntakeRecord,
  permissions: RolePermissions,
): CustomerIntakeRecord {
  if (permissions.viewCustomerPii) return { ...intake };
  const copy: CustomerIntakeRecord = { ...intake };
  delete copy.contactName;
  delete copy.contactEmail;
  delete copy.contactPhone;
  return copy;
}

export function redactInteractionForPermissions(
  interaction: CustomerInteractionRecord,
  permissions: RolePermissions,
): CustomerInteractionRecord {
  if (permissions.viewCustomerPii) return { ...interaction };
  return {
    ...interaction,
    createdByEmail: '[restricted]',
  };
}

export function redactDraftForPermissions(
  draft: AmuQuotationDraft,
  permissions: RolePermissions,
): AmuQuotationDraft {
  const lines = draft.lines.map((line) => {
    const lineCopy = { ...line };
    if (!permissions.viewCostsAndMargins) {
      delete lineCopy.unitCost;
    }
    return lineCopy;
  });
  const copy: AmuQuotationDraft = { ...draft, lines };
  if (!permissions.viewCostsAndMargins) {
    delete copy.estimatedMarginPct;
    delete copy.estimatedGrossProfit;
  }
  return copy;
}

export function createWorkflowId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}
