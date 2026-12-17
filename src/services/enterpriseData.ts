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
  type FilteredCustomer,
  type FilteredIntegrationConfig,
  type FilteredProduct,
  type FilteredPurchaseOrder,
  type FilteredQuotation,
  type FilteredReplenishmentOpportunity,
  type FilteredServiceRecord,
  type FilteredWorkspacePayload,
  type InventoryItem,
  type KnowledgeDoc,
  type SalesOrder,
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
  salesOrders: SalesOrder[];
  replenishmentOpportunities: FilteredReplenishmentOpportunity[];
  assets: Asset[];
  serviceRecords: FilteredServiceRecord[];
  knowledgeDocs: KnowledgeDoc[];
  integrations: FilteredIntegrationConfig[];
  auditLogs: AuditLog[];
  users: UserProfile[];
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
    const isBootstrapAdmin = emailVerified && cleanEmail.toLowerCase() === 'hannaalexz12@gmail.com';
    const profile: UserProfile = {
      uid,
      email: cleanEmail,
      displayName: cleanDisplayName,
      role: isBootstrapAdmin ? EnterpriseRole.SYSTEM_ADMIN : EnterpriseRole.AUDITOR,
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

async function safeGetCollection<T>(colName: string, maxRows = 100): Promise<T[]> {
  try {
    const q = query(collection(db, colName), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colName);
  }
}

export async function loadWorkspaceDataset(
  authContext: AuthContext,
  branchId?: string,
): Promise<WorkspaceDataset> {
  const serverWorkspace = await loadWorkspacePayloadWithClient(apiRequestJson, branchId);

  let auditLogs: AuditLog[] = [];
  if (authContext.role === EnterpriseRole.SYSTEM_ADMIN && authContext.permissions.viewAuditLogs) {
    try {
      auditLogs = await safeGetCollection<AuditLog>('auditLogs', 80);
    } catch {
      auditLogs = [];
    }
  }

  let users: UserProfile[] = [];
  if (authContext.role === EnterpriseRole.SYSTEM_ADMIN) {
    try {
      users = await safeGetCollection<UserProfile>('users', 50);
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
  };
}

export async function loadUserConversations(uid: string): Promise<AiConversation[]> {
  try {
    const q = query(collection(db, 'aiConversations'), where('ownerUid', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AiConversation);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'aiConversations');
  }
}

export async function loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]> {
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
}

export async function appendAiConversationMessage(params: {
  convId: string;
  title: string;
  moduleContext: string;
  message: Omit<AiMessage, 'id' | 'ownerUid'>;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const convRef = doc(db, 'aiConversations', params.convId);
  try {
    const convSnap = await getDoc(convRef);
    if (!convSnap.exists()) {
      await setDoc(convRef, {
        id: params.convId,
        ownerUid: user.uid,
        title: params.title.slice(0, 150),
        moduleContext: params.moduleContext,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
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
}
