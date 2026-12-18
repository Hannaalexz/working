import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const RULES_PATH = path.join(process.cwd(), 'firestore.rules');
const PROJECT_ID = 'amu-rules-audit-test';

interface RulesTestingApi {
  initializeTestEnvironment(config: {
    projectId: string;
    firestore: { rules: string; host?: string; port?: number };
  }): Promise<RulesTestEnvironment>;
  assertFails(promise: Promise<unknown>): Promise<unknown>;
  assertSucceeds(promise: Promise<unknown>): Promise<unknown>;
}

interface RulesTestEnvironment {
  authenticatedContext(
    userId: string,
    tokenOptions?: Record<string, unknown>,
  ): { firestore(): any };
  unauthenticatedContext(): { firestore(): any };
  withSecurityRulesDisabled(fn: (context: { firestore(): any }) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}

async function loadRulesTestingIfAvailable(): Promise<{
  api: RulesTestingApi | null;
  skipReason: string | null;
}> {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    return {
      api: null,
      skipReason:
        'FIRESTORE_EMULATOR_HOST not set (Firebase CLI & Java runtime required to start Firestore Emulator).',
    };
  }
  try {
    const modName = '@firebase/rules-unit-testing';
    const loaded = (await import(modName)) as RulesTestingApi;
    return { api: loaded, skipReason: null };
  } catch {
    return {
      api: null,
      skipReason: '@firebase/rules-unit-testing package is not installed.',
    };
  }
}

const availability = await loadRulesTestingIfAvailable();

test(
  'Batch 3B Emulator Suite: executes all 12 Firestore security boundary scenarios against Firestore Emulator',
  { skip: availability.skipReason ?? false },
  async () => {
    const rulesApi = availability.api!;
    const { initializeTestEnvironment, assertFails, assertSucceeds } = rulesApi;
    const { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where, limit, serverTimestamp } =
      await import('firebase/firestore');

    const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
    const testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
        host,
        port: Number(portStr) || 8080,
      },
    });

    try {
      await testEnv.clearFirestore();

      // Seed fixtures using admin rules-disabled context
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'test', 'connection'), { ok: true });
        await setDoc(doc(db, 'admins', 'uid_admin'), { grantedBy: 'server' });
        await setDoc(doc(db, 'users', 'uid_owner'), {
          uid: 'uid_owner',
          email: 'owner@amu.example',
          displayName: 'Owner Rep',
          role: 'Read-Only Auditor',
          branchId: 'branch_addis_hq',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'products', 'prod_1'), { sku: 'MFP-1', costPrice: 1200 });
        await setDoc(doc(db, 'customers', 'cust_1'), { name: 'Bank Corp', contactEmail: 'c@bank.example' });
        await setDoc(doc(db, 'auditLogs', 'log_1'), { action: 'LOGIN', actorUid: 'uid_owner' });
        await setDoc(doc(db, 'knowledgeDocs', 'kb_1'), { title: 'Policy', category: 'Pricing Policy' });
        await setDoc(doc(db, 'aiConversations', 'conv_owner'), {
          id: 'conv_owner',
          ownerUid: 'uid_owner',
          title: 'Owner Chat',
          moduleContext: 'overview',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'aiConversations', 'conv_owner', 'messages', 'msg_owner'), {
          id: 'msg_owner',
          ownerUid: 'uid_owner',
          role: 'user',
          content: 'Hello',
          createdAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'unmatchedCollection', 'doc_1'), { secret: true });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const unverifiedDb = testEnv
        .authenticatedContext('uid_unverified', { email: 'unv@amu.example', email_verified: false })
        .firestore();
      const ownerDb = testEnv
        .authenticatedContext('uid_owner', { email: 'owner@amu.example', email_verified: true })
        .firestore();
      const attackerDb = testEnv
        .authenticatedContext('uid_attacker', { email: 'attacker@amu.example', email_verified: true })
        .firestore();
      const legacyEmailDb = testEnv
        .authenticatedContext('uid_not_in_admins', {
          email: 'unmarked-admin-candidate@amu.example',
          email_verified: true,
        })
        .firestore();
      const adminDb = testEnv
        .authenticatedContext('uid_admin', { email: 'secadmin@amu.example', email_verified: true })
        .firestore();

      // 1. Unauthenticated access denied
      await assertFails(getDoc(doc(unauthDb, 'test', 'connection')));
      await assertFails(getDoc(doc(unauthDb, 'aiConversations', 'conv_owner')));
      await assertFails(getDoc(doc(unauthDb, 'products', 'prod_1')));

      // 2. Unverified users denied
      await assertFails(getDoc(doc(unverifiedDb, 'test', 'connection')));
      await assertFails(
        setDoc(doc(unverifiedDb, 'users', 'uid_unverified'), {
          uid: 'uid_unverified',
          email: 'unv@amu.example',
          displayName: 'Unverified',
          role: 'Read-Only Auditor',
          branchId: 'branch_addis_hq',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      await assertSucceeds(getDoc(doc(ownerDb, 'test', 'connection')));

      // 3. Operational collections completely inaccessible from browser (even admin)
      for (const col of [
        'branches',
        'products',
        'inventory',
        'purchaseOrders',
        'salesOrders',
        'quotations',
        'customers',
        'replenishmentOpportunities',
        'assets',
        'serviceRecords',
        'integrations',
      ]) {
        await assertFails(getDoc(doc(ownerDb, col, 'prod_1')));
        await assertFails(getDoc(doc(adminDb, col, 'prod_1')));
        await assertFails(setDoc(doc(adminDb, col, 'new_doc'), { test: true }));
      }

      // 4. User profile self-access & cross-user isolation
      await assertSucceeds(getDoc(doc(ownerDb, 'users', 'uid_owner')));
      await assertSucceeds(
        updateDoc(doc(ownerDb, 'users', 'uid_owner'), {
          displayName: 'Updated Owner',
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(getDoc(doc(attackerDb, 'users', 'uid_owner')));
      await assertFails(getDocs(query(collection(attackerDb, 'users'), limit(10))));

      // 5 & 6. User role escalation, self branch/active tampering, & client admin marker forgery denied
      await assertFails(
        setDoc(doc(attackerDb, 'users', 'uid_attacker'), {
          uid: 'uid_attacker',
          email: 'attacker@amu.example',
          displayName: 'Attacker',
          role: 'System Administrator',
          branchId: 'branch_addis_hq',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'users', 'uid_owner'), {
          role: 'System Administrator',
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'users', 'uid_owner'), {
          branchId: 'branch_adama',
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'users', 'uid_owner'), {
          active: false,
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(setDoc(doc(attackerDb, 'admins', 'uid_attacker'), { admin: true }));

      // 6. Private conversation isolation & document ID binding
      await assertSucceeds(getDoc(doc(ownerDb, 'aiConversations', 'conv_owner')));
      await assertFails(getDoc(doc(attackerDb, 'aiConversations', 'conv_owner')));
      await assertFails(
        getDocs(query(collection(attackerDb, 'aiConversations'), where('ownerUid', '==', 'uid_owner'), limit(10))),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_actual'), {
          id: 'conv_mismatched',
          ownerUid: 'uid_owner',
          title: 'Mismatch',
          moduleContext: 'overview',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );

      // 7, 14, 15. Nested message ownership, path-ID matching, & full list element validation (type, count <= 15, size <= 500)
      await assertSucceeds(getDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_owner')));
      await assertFails(getDoc(doc(attackerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_owner')));
      await assertFails(
        setDoc(doc(attackerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_evil'), {
          id: 'msg_evil',
          ownerUid: 'uid_attacker',
          role: 'user',
          content: 'Injected',
          createdAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_actual_id'), {
          id: 'msg_mismatched_id',
          ownerUid: 'uid_owner',
          role: 'user',
          content: 'Mismatched ID',
          createdAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_bad_list'), {
          id: 'msg_bad_list',
          ownerUid: 'uid_owner',
          role: 'assistant',
          content: 'Bad toolCalls element at index > 0',
          toolCalls: ['ok_tool', { injected: true }],
          createdAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_oversized_item'), {
          id: 'msg_oversized_item',
          ownerUid: 'uid_owner',
          role: 'assistant',
          content: 'Oversized citation string > 500 chars',
          citations: ['ok', 'x'.repeat(501)],
          createdAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_too_many'), {
          id: 'msg_too_many',
          ownerUid: 'uid_owner',
          role: 'assistant',
          content: 'More than 15 toolCalls',
          toolCalls: Array.from({ length: 16 }, (_, i) => `tool_${i}`),
          createdAt: serverTimestamp(),
        }),
      );
      await assertSucceeds(
        setDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_good_list'), {
          id: 'msg_good_list',
          ownerUid: 'uid_owner',
          role: 'assistant',
          content: 'Good toolCalls',
          toolCalls: ['get_inventory_levels', 'run_forecast'],
          citations: ['Policy 1', 'Policy 2'],
          createdAt: serverTimestamp(),
        }),
      );

      // 8. Message immutability
      await assertFails(
        updateDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_owner'), {
          content: 'Tampered',
        }),
      );
      await assertFails(deleteDoc(doc(ownerDb, 'aiConversations', 'conv_owner', 'messages', 'msg_owner')));

      // 9. Audit log access (no browser writes, admin-only reads)
      await assertFails(getDoc(doc(ownerDb, 'auditLogs', 'log_1')));
      await assertFails(setDoc(doc(adminDb, 'auditLogs', 'log_forged'), { action: 'FORGE' }));
      await assertFails(updateDoc(doc(adminDb, 'auditLogs', 'log_1'), { action: 'TAMPER' }));
      await assertFails(deleteDoc(doc(adminDb, 'auditLogs', 'log_1')));
      await assertSucceeds(getDoc(doc(adminDb, 'auditLogs', 'log_1')));

      // 10. Knowledge document access
      await assertFails(getDoc(doc(ownerDb, 'knowledgeDocs', 'kb_1')));
      await assertFails(setDoc(doc(ownerDb, 'knowledgeDocs', 'kb_evil'), { title: 'Evil' }));
      await assertFails(setDoc(doc(adminDb, 'knowledgeDocs', 'kb_admin_write'), { title: 'Write' }));
      await assertSucceeds(getDoc(doc(adminDb, 'knowledgeDocs', 'kb_1')));

      // 11. Administrator authorization requires /admins/{uid}, not hardcoded email
      await assertFails(getDoc(doc(legacyEmailDb, 'auditLogs', 'log_1')));
      await assertFails(getDoc(doc(legacyEmailDb, 'knowledgeDocs', 'kb_1')));
      await assertSucceeds(getDocs(query(collection(adminDb, 'users'), limit(10))));

      // 12. Default-deny on unmatched collections and subcollections
      await assertFails(getDoc(doc(adminDb, 'unmatchedCollection', 'doc_1')));
      await assertFails(setDoc(doc(adminDb, 'unmatchedCollection', 'doc_2'), { x: 1 }));
      await assertFails(getDoc(doc(adminDb, 'products', 'prod_1', 'nested', 'n1')));

      // 13. Private user preferences isolation & schema bounds
      await assertSucceeds(
        setDoc(doc(ownerDb, 'users', 'uid_owner', 'private', 'prefs'), {
          ownerUid: 'uid_owner',
          theme: 'light',
          defaultHorizonDays: 30,
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(getDoc(doc(attackerDb, 'users', 'uid_owner', 'private', 'prefs')));
      await assertFails(
        setDoc(doc(attackerDb, 'users', 'uid_owner', 'private', 'prefs'), {
          ownerUid: 'uid_attacker',
          theme: 'light',
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'users', 'uid_owner', 'private', 'bad_horizon'), {
          ownerUid: 'uid_owner',
          defaultHorizonDays: 999,
          updatedAt: serverTimestamp(),
        }),
      );

      // 14. Conversation immutable ownerUid and createdAt on update
      await assertFails(
        updateDoc(doc(ownerDb, 'aiConversations', 'conv_owner'), {
          ownerUid: 'uid_attacker',
          title: 'Hijacked',
          moduleContext: 'overview',
          updatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'aiConversations', 'conv_owner'), {
          title: 'Renamed safely',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    } finally {
      await testEnv.cleanup();
    }
  },
);
