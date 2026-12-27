import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { apiRequestJson, auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  EnterpriseRole,
  type AdvisoryDraftRecord,
  type AdvisoryDraftType,
  type AiConversation,
  type AiMessage,
  type Asset,
  type AuditLog,
  type AuthContext,
  type Branch,
  type DataProvenance,
  type EnterpriseMetricsSummary,
  type FilteredCustomer,
  type FilteredIntegrationConfig,
  type FilteredProduct,
  type FilteredPurchaseOrder,
  type FilteredQuotation,
  type FilteredReplenishmentOpportunity,
  type FilteredSalesOrder,
  type FilteredServiceRecord,
  type FilteredWorkspacePayload,
  type GoodsReceiptRecord,
  type InventoryItem,
  type KnowledgeDoc,
  type UserProfile,
  type UserWorkspacePreferences,
  type WorkspaceRedactions,
} from '../types/enterprise.ts';
import { fetchServerAuthContextWithClient, loadWorkspacePayloadWithClient } from './workspaceApi.ts';

export interface WorkspaceDataset {
  provenance?: DataProvenance;
  viewer?: FilteredWorkspacePayload['viewer'];
  redactions?: WorkspaceRedactions;
  branches: Branch[];
  products: FilteredProduct[];
  inventory: InventoryItem[];
  purchaseOrders: FilteredPurchaseOrder[];
  customers: FilteredCustomer[];
  quotations: FilteredQuotation[];
  salesOrders: FilteredSalesOrder[];
  replenishmentOpportunities: FilteredReplenishmentOpportunity[];
  assets: Asset[];
  serviceRecords: FilteredServiceRecord[];
  goodsReceipts?: GoodsReceiptRecord[];
  knowledgeDocs: KnowledgeDoc[];
  integrations: FilteredIntegrationConfig[];
  auditLogs: AuditLog[];
  users: UserProfile[];
  metricsSummary?: EnterpriseMetricsSummary;
}

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function fetchServerAuthContext(): Promise<AuthContext> {
  return fetchServerAuthContextWithClient(apiRequestJson);
}

/**
 * Syncs non-authoritative Firebase user profile display metadata in Firestore.
 * Role, permissions, active status, and branch scope MUST ONLY come from GET /api/auth/me.
 */
export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
  emailVerified = auth.currentUser?.emailVerified === true,
): Promise<UserProfile> {
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    if (!emailVerified) {
      throw new Error('Verified email is required before initializing an enterprise user profile.');
    }
    const cleanEmail = email.slice(0, 160);
    const cleanDisplayName = (displayName || cleanEmail.split('@')[0] || 'User').slice(0, 120);
    const profile: UserProfile = {
      uid,
      email: cleanEmail,
      displayName: cleanDisplayName,
      role: EnterpriseRole.AUDITOR,
      branchId: 'branch_addis_hq',
      active: true,
    };
    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

/**
 * Direct browser writes to Firestore auditLogs are disabled under Batch 2D hardening.
 * Trusted security audit events are recorded exclusively server-side on the Express backend.
 */
export async function writeAuditLog(_params: {
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  // Intentionally disabled on client; browser must not forge audit records.
}

export async function loadWorkspaceDataset(
  authContext: AuthContext,
  branchId?: string,
): Promise<WorkspaceDataset> {
  const serverWorkspace = await loadWorkspacePayloadWithClient(apiRequestJson, branchId);

  let metricsSummary: EnterpriseMetricsSummary | undefined = serverWorkspace.metricsSummary;
  if (!metricsSummary) {
    try {
      const querySuffix =
        branchId && branchId !== 'all' ? `?branchId=${encodeURIComponent(branchId)}` : '';
      const summaryPayload = await apiRequestJson<{ summary?: EnterpriseMetricsSummary }>(
        `/api/analytics/summary${querySuffix}`,
        { method: 'GET' },
      );
      if (summaryPayload?.summary) {
        metricsSummary = summaryPayload.summary;
      }
    } catch {
      metricsSummary = undefined;
    }
  }

  let auditLogs: AuditLog[] = [];
  if (authContext.permissions.viewAuditLogs) {
    try {
      const auditPayload = await apiRequestJson<{ auditLogs?: AuditLog[] }>('/api/audit-logs', {
        method: 'GET',
      });
      auditLogs = Array.isArray(auditPayload?.auditLogs) ? auditPayload.auditLogs : [];
    } catch {
      auditLogs = [];
    }
  }

  let users: UserProfile[] = [];
  if (authContext.role === EnterpriseRole.SYSTEM_ADMIN) {
    try {
      const userPayload = await apiRequestJson<{ users?: UserProfile[] }>('/api/admin/users', {
        method: 'GET',
      });
      users = Array.isArray(userPayload?.users) ? userPayload.users : [];
    } catch {
      users = [];
    }
  }

  return {
    provenance: serverWorkspace.provenance,
    viewer: serverWorkspace.viewer,
    redactions: serverWorkspace.redactions,
    branches: serverWorkspace.branches,
    products: serverWorkspace.products,
    inventory: serverWorkspace.inventory,
    purchaseOrders: serverWorkspace.purchaseOrders,
    customers: serverWorkspace.customers,
    quotations: serverWorkspace.quotations,
    salesOrders: serverWorkspace.salesOrders,
    replenishmentOpportunities: serverWorkspace.replenishmentOpportunities,
    assets: serverWorkspace.assets,
    serviceRecords: serverWorkspace.serviceRecords,
    goodsReceipts: serverWorkspace.goodsReceipts ?? [],
    knowledgeDocs: serverWorkspace.knowledgeDocs,
    integrations: serverWorkspace.integrations,
    auditLogs,
    users,
    metricsSummary,
  };
}

export interface ConversationHistoryRepository {
  loadUserConversations(uid: string): Promise<AiConversation[]>;
  loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]>;
  appendMessage(params: {
    convId: string;
    title: string;
    moduleContext: string;
    message: Omit<AiMessage, 'id' | 'ownerUid'>;
  }): Promise<void>;
}

/**
 * Current Firebase/Firestore demonstration adapter for per-user AI conversation history.
 * Future PostgreSQL deployments can swap this adapter for an Express HTTP repository
 * without changing AiAssistantView.tsx or conversation data models.
 */
const knownConversationIds = new Set<string>();

function toSortableMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === 'object' && value !== null) {
    const ts = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof ts.toMillis === 'function') {
      try {
        return ts.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return 0;
}

export function sortConversationsChronologically(list: AiConversation[]): AiConversation[] {
  return [...list].sort((a, b) => {
    const diff = toSortableMillis(b.updatedAt ?? b.createdAt) - toSortableMillis(a.updatedAt ?? a.createdAt);
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  });
}

export function sortMessagesChronologically(list: AiMessage[]): AiMessage[] {
  return [...list].sort((a, b) => {
    const diff = toSortableMillis(a.createdAt) - toSortableMillis(b.createdAt);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

export const firestoreConversationHistoryRepository: ConversationHistoryRepository = {
  async loadUserConversations(uid: string): Promise<AiConversation[]> {
    try {
      const q = query(collection(db, 'aiConversations'), where('ownerUid', '==', uid), limit(25));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as AiConversation);
      for (const conv of list) {
        if (conv.id) knownConversationIds.add(conv.id);
      }
      return sortConversationsChronologically(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'aiConversations');
    }
  },

  async loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]> {
    try {
      const q = query(
        collection(db, 'aiConversations', convId, 'messages'),
        where('ownerUid', '==', uid),
        limit(60),
      );
      const snap = await getDocs(q);
      return sortMessagesChronologically(snap.docs.map((d) => d.data() as AiMessage));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `aiConversations/${convId}/messages`);
    }
  },

  async appendMessage(params): Promise<void> {
    const user = auth.currentUser;
    if (!user) return;
    const convRef = doc(db, 'aiConversations', params.convId);
    try {
      let exists = knownConversationIds.has(params.convId);
      if (!exists) {
        // firestore.rules allows get only when the document already exists and belongs to ownerUid;
        // a brand-new convId fails getDoc with permission-denied, so fall through to create.
        try {
          const convSnap = await getDoc(convRef);
          exists = convSnap.exists();
        } catch {
          exists = false;
        }
      }
      if (!exists) {
        await setDoc(convRef, {
          id: params.convId,
          ownerUid: user.uid,
          title: params.title.slice(0, 150),
          moduleContext: params.moduleContext,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownConversationIds.add(params.convId);
      } else {
        await updateDoc(convRef, {
          ownerUid: user.uid,
          title: params.title.slice(0, 150),
          moduleContext: params.moduleContext,
          updatedAt: serverTimestamp(),
        });
      }
      const msgId = makeId('msg');
      await setDoc(doc(db, 'aiConversations', params.convId, 'messages', msgId), {
        id: msgId,
        ownerUid: user.uid,
        role: params.message.role,
        content: params.message.content.slice(0, 11500),
        toolCalls: (params.message.toolCalls ?? []).slice(0, 15),
        citations: (params.message.citations ?? []).slice(0, 15),
        tokenEstimate: params.message.tokenEstimate ?? Math.ceil(params.message.content.length / 4),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `aiConversations/${params.convId}`);
    }
  },
};

let serverPostgresAvailable: boolean | null = null;
let serverPostgresCheckPromise: Promise<boolean> | null = null;

async function isServerPostgresPersistenceActive(): Promise<boolean> {
  if (serverPostgresAvailable !== null) return serverPostgresAvailable;
  if (!serverPostgresCheckPromise) {
    serverPostgresCheckPromise = fetch('/api/health', { method: 'GET' })
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { databaseConnected?: boolean } | null;
        serverPostgresAvailable = Boolean(body?.databaseConnected);
        return serverPostgresAvailable;
      })
      .catch(() => {
        serverPostgresAvailable = false;
        return false;
      })
      .finally(() => {
        serverPostgresCheckPromise = null;
      });
  }
  return serverPostgresCheckPromise;
}

export function resetServerPostgresDetectionForTests(override: boolean | null = null): void {
  serverPostgresAvailable = override;
  serverPostgresCheckPromise = null;
}

/**
 * PostgreSQL API adapter for per-user AI conversation history.
 * Reuses the existing ConversationHistoryRepository interface; delegates to
 * authenticated Express endpoints backed by PostgreSQL when active.
 */
export const apiConversationHistoryRepository: ConversationHistoryRepository = {
  async loadUserConversations(_uid: string): Promise<AiConversation[]> {
    const res = await apiRequestJson<{ conversations?: AiConversation[] }>(
      '/api/ai/conversations',
      { method: 'GET' },
    );
    return sortConversationsChronologically(Array.isArray(res?.conversations) ? res.conversations : []);
  },

  async loadConversationMessages(convId: string, _uid: string): Promise<AiMessage[]> {
    const res = await apiRequestJson<{ messages?: AiMessage[] }>(
      `/api/ai/conversations/${encodeURIComponent(convId)}/messages`,
      { method: 'GET' },
    );
    return sortMessagesChronologically(Array.isArray(res?.messages) ? res.messages : []);
  },

  async appendMessage(params): Promise<void> {
    await apiRequestJson(
      `/api/ai/conversations/${encodeURIComponent(params.convId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: params.title,
          moduleContext: params.moduleContext,
          role: params.message.role,
          content: params.message.content,
          toolCalls: params.message.toolCalls ?? [],
          citations: params.message.citations ?? [],
        }),
      },
    );
  },
};

const hybridConversationHistoryRepository: ConversationHistoryRepository = {
  async loadUserConversations(uid: string): Promise<AiConversation[]> {
    if (await isServerPostgresPersistenceActive()) {
      return apiConversationHistoryRepository.loadUserConversations(uid);
    }
    return firestoreConversationHistoryRepository.loadUserConversations(uid);
  },
  async loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]> {
    if (await isServerPostgresPersistenceActive()) {
      return apiConversationHistoryRepository.loadConversationMessages(convId, uid);
    }
    return firestoreConversationHistoryRepository.loadConversationMessages(convId, uid);
  },
  async appendMessage(params): Promise<void> {
    if (await isServerPostgresPersistenceActive()) {
      return apiConversationHistoryRepository.appendMessage(params);
    }
    return firestoreConversationHistoryRepository.appendMessage(params);
  },
};

let activeConversationRepository: ConversationHistoryRepository =
  hybridConversationHistoryRepository;

export function setConversationHistoryRepository(repo: ConversationHistoryRepository): void {
  activeConversationRepository = repo;
}

export function loadUserConversations(uid: string): Promise<AiConversation[]> {
  return activeConversationRepository.loadUserConversations(uid);
}

export function loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]> {
  return activeConversationRepository.loadConversationMessages(convId, uid);
}

export function appendAiConversationMessage(params: {
  convId: string;
  title: string;
  moduleContext: string;
  message: Omit<AiMessage, 'id' | 'ownerUid'>;
}): Promise<void> {
  return activeConversationRepository.appendMessage(params);
}

// ---------------------------------------------------------------------------
// Database-independent AMU Advisory Draft Repository
// Stores owner-scoped, branch-tagged non-official drafts (quotation | solution)
// ---------------------------------------------------------------------------

export const MAX_ADVISORY_DRAFT_PAYLOAD_BYTES = 60000;

export interface SaveAdvisoryDraftInput {
  id: string;
  branchId: string;
  draftType: AdvisoryDraftType;
  title: string;
  payloadJson: string;
}

export interface AdvisoryDraftRepository {
  listDrafts(uid: string, draftType?: AdvisoryDraftType): Promise<AdvisoryDraftRecord[]>;
  saveDraft(uid: string, input: SaveAdvisoryDraftInput): Promise<AdvisoryDraftRecord>;
  deleteDraft(uid: string, draftId: string): Promise<void>;
}

const knownAdvisoryDraftIds = new Set<string>();

function sanitizeDraftId(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || makeId('draft');
}

export function sortAdvisoryDrafts(list: AdvisoryDraftRecord[]): AdvisoryDraftRecord[] {
  return [...list].sort((a, b) => {
    const diff = toSortableMillis(b.updatedAt ?? b.createdAt) - toSortableMillis(a.updatedAt ?? a.createdAt);
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  });
}

export const firestoreAdvisoryDraftRepository: AdvisoryDraftRepository = {
  async listDrafts(uid: string, draftType?: AdvisoryDraftType): Promise<AdvisoryDraftRecord[]> {
    try {
      const q = query(
        collection(db, 'advisoryDrafts'),
        where('ownerUid', '==', uid),
        limit(50),
      );
      const snap = await getDocs(q);
      const records = snap.docs
        .map((d) => d.data() as AdvisoryDraftRecord)
        .filter((record) => !draftType || record.draftType === draftType);
      for (const record of records) {
        if (record.id) knownAdvisoryDraftIds.add(record.id);
      }
      return sortAdvisoryDrafts(records);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'advisoryDrafts');
    }
  },

  async saveDraft(uid: string, input: SaveAdvisoryDraftInput): Promise<AdvisoryDraftRecord> {
    const id = sanitizeDraftId(input.id);
    const branchId = input.branchId.trim().slice(0, 64) || 'branch_addis_hq';
    const title = input.title.trim().slice(0, 160) || 'Untitled Advisory Draft';
    if (input.payloadJson.length > MAX_ADVISORY_DRAFT_PAYLOAD_BYTES) {
      throw new Error(`Advisory draft payload exceeds maximum size (${MAX_ADVISORY_DRAFT_PAYLOAD_BYTES} bytes).`);
    }
    const ref = doc(db, 'advisoryDrafts', id);
    try {
      let exists = knownAdvisoryDraftIds.has(id);
      if (!exists) {
        try {
          const snap = await getDoc(ref);
          exists = snap.exists();
        } catch {
          exists = false;
        }
      }
      const nowIso = new Date().toISOString();
      if (!exists) {
        await setDoc(ref, {
          id,
          ownerUid: uid,
          branchId,
          draftType: input.draftType,
          title,
          status: 'Draft',
          payloadJson: input.payloadJson,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownAdvisoryDraftIds.add(id);
      } else {
        await updateDoc(ref, {
          branchId,
          title,
          status: 'Draft',
          payloadJson: input.payloadJson,
          updatedAt: serverTimestamp(),
        });
      }
      return {
        id,
        ownerUid: uid,
        branchId,
        draftType: input.draftType,
        title,
        status: 'Draft',
        payloadJson: input.payloadJson,
        updatedAt: nowIso,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `advisoryDrafts/${id}`);
    }
  },

  async deleteDraft(_uid: string, draftId: string): Promise<void> {
    const id = sanitizeDraftId(draftId);
    try {
      await deleteDoc(doc(db, 'advisoryDrafts', id));
      knownAdvisoryDraftIds.delete(id);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `advisoryDrafts/${id}`);
    }
  },
};

let activeAdvisoryDraftRepository: AdvisoryDraftRepository = firestoreAdvisoryDraftRepository;

export function setAdvisoryDraftRepository(repo: AdvisoryDraftRepository): void {
  activeAdvisoryDraftRepository = repo;
}

export function listAdvisoryDrafts(
  uid: string,
  draftType?: AdvisoryDraftType,
): Promise<AdvisoryDraftRecord[]> {
  return activeAdvisoryDraftRepository.listDrafts(uid, draftType);
}

export function saveAdvisoryDraft(
  uid: string,
  input: SaveAdvisoryDraftInput,
): Promise<AdvisoryDraftRecord> {
  return activeAdvisoryDraftRepository.saveDraft(uid, input);
}

export function deleteAdvisoryDraft(uid: string, draftId: string): Promise<void> {
  return activeAdvisoryDraftRepository.deleteDraft(uid, draftId);
}

// ---------------------------------------------------------------------------
// Database-independent User Preferences Repository
// Reuses existing Firestore /users/{uid}/private/preferences rule boundary
// ---------------------------------------------------------------------------

export interface UserPreferencesRepository {
  loadPreferences(uid: string): Promise<UserWorkspacePreferences | null>;
  savePreferences(
    uid: string,
    prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
  ): Promise<UserWorkspacePreferences>;
}

const PREFS_DOC_ID = 'preferences';

export const firestoreUserPreferencesRepository: UserPreferencesRepository = {
  async loadPreferences(uid: string): Promise<UserWorkspacePreferences | null> {
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'private', PREFS_DOC_ID));
      return snap.exists() ? (snap.data() as UserWorkspacePreferences) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${uid}/private/${PREFS_DOC_ID}`);
    }
  },

  async savePreferences(
    uid: string,
    prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
  ): Promise<UserWorkspacePreferences> {
    const payload: Record<string, unknown> = {
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    };
    const cleanBranch = prefs.preferredBranchId?.trim();
    if (cleanBranch) {
      payload.preferredBranchId = cleanBranch.slice(0, 64);
    }
    if (prefs.theme === 'light' || prefs.theme === 'dark' || prefs.theme === 'system') {
      payload.theme = prefs.theme;
    }
    if (
      prefs.defaultHorizonDays !== undefined &&
      [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)
    ) {
      payload.defaultHorizonDays = prefs.defaultHorizonDays;
    }
    try {
      await setDoc(doc(db, 'users', uid, 'private', PREFS_DOC_ID), payload);
      return {
        ownerUid: uid,
        ...(cleanBranch ? { preferredBranchId: cleanBranch.slice(0, 64) } : {}),
        ...(prefs.theme ? { theme: prefs.theme } : {}),
        ...(prefs.defaultHorizonDays !== undefined ? { defaultHorizonDays: prefs.defaultHorizonDays } : {}),
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/${PREFS_DOC_ID}`);
    }
  },
};

/**
 * PostgreSQL API adapter for user workspace preferences.
 * Reuses the existing UserPreferencesRepository interface.
 */
export const apiUserPreferencesRepository: UserPreferencesRepository = {
  async loadPreferences(_uid: string): Promise<UserWorkspacePreferences | null> {
    const res = await apiRequestJson<{ preferences?: UserWorkspacePreferences | null }>(
      '/api/preferences',
      { method: 'GET' },
    );
    return res?.preferences ?? null;
  },

  async savePreferences(
    _uid: string,
    prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
  ): Promise<UserWorkspacePreferences> {
    const res = await apiRequestJson<{ preferences: UserWorkspacePreferences }>(
      '/api/preferences',
      {
        method: 'PUT',
        body: JSON.stringify(prefs),
      },
    );
    return res.preferences;
  },
};

const hybridUserPreferencesRepository: UserPreferencesRepository = {
  async loadPreferences(uid: string): Promise<UserWorkspacePreferences | null> {
    if (await isServerPostgresPersistenceActive()) {
      return apiUserPreferencesRepository.loadPreferences(uid);
    }
    return firestoreUserPreferencesRepository.loadPreferences(uid);
  },
  async savePreferences(
    uid: string,
    prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
  ): Promise<UserWorkspacePreferences> {
    if (await isServerPostgresPersistenceActive()) {
      return apiUserPreferencesRepository.savePreferences(uid, prefs);
    }
    return firestoreUserPreferencesRepository.savePreferences(uid, prefs);
  },
};

let activeUserPreferencesRepository: UserPreferencesRepository = hybridUserPreferencesRepository;

export function setUserPreferencesRepository(repo: UserPreferencesRepository): void {
  activeUserPreferencesRepository = repo;
}

export function loadUserPreferences(uid: string): Promise<UserWorkspacePreferences | null> {
  return activeUserPreferencesRepository.loadPreferences(uid);
}

export function saveUserPreferences(
  uid: string,
  prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
): Promise<UserWorkspacePreferences> {
  return activeUserPreferencesRepository.savePreferences(uid, prefs);
}
