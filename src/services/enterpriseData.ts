import {
  collection,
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
import { computeEnterpriseMetricsSummary } from '../engines/businessMetrics.ts';
import { apiRequestJson, auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  EnterpriseRole,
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

  if (!metricsSummary) {
    metricsSummary = computeEnterpriseMetricsSummary(serverWorkspace, authContext.permissions);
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

export const firestoreConversationHistoryRepository: ConversationHistoryRepository = {
  async loadUserConversations(uid: string): Promise<AiConversation[]> {
    try {
      const q = query(collection(db, 'aiConversations'), where('ownerUid', '==', uid), limit(25));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as AiConversation);
      for (const conv of list) {
        if (conv.id) knownConversationIds.add(conv.id);
      }
      return list;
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
      return snap.docs.map((d) => d.data() as AiMessage);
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

let activeConversationRepository: ConversationHistoryRepository =
  firestoreConversationHistoryRepository;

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
