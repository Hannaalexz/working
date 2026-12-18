import type { App as FirebaseAdminApp } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { EnterpriseRole, type AmuGroup } from '../types/enterprise.ts';
import { cloneAmuGroup, getDefaultBuiltInAmuGroups } from './amuGroups.ts';
import {
  AuthBootstrapConflictError,
  sanitizeAuditEvent,
  type AmuGroupRepository,
  type AuthDirectoryRepository,
  type AuthPersistenceBundle,
  type SecurityAuditRepository,
  type ServerAuthAuditEvent,
  type ServerUserAssignment,
} from './authRepository.ts';

/**
 * Current Firebase demonstration persistence adapter using firebase-admin/firestore.
 * Isolated from business logic behind AuthDirectoryRepository & SecurityAuditRepository
 * so a future PostgreSQL adapter can replace it without modifying domain services or API contracts.
 */
export class FirestoreAdminAuthPersistence implements AuthPersistenceBundle {
  readonly backend = 'firestore-admin' as const;
  readonly durable = true;
  private readonly db: Firestore;

  constructor(adminApp: FirebaseAdminApp, firestoreDatabaseId?: string) {
    this.db = firestoreDatabaseId
      ? getFirestore(adminApp, firestoreDatabaseId)
      : getFirestore(adminApp);
  }

  private writeUserAndAdminMarkerInBatch(
    txOrBatch: {
      set: (ref: FirebaseFirestore.DocumentReference, data: unknown) => void;
      delete: (ref: FirebaseFirestore.DocumentReference) => void;
    },
    record: ServerUserAssignment,
  ): void {
    const userRef = this.db.collection('serverAuthUsers').doc(record.uid);
    txOrBatch.set(userRef, record);

    const adminMarkerRef = this.db.collection('admins').doc(record.uid);
    if (record.role === EnterpriseRole.SYSTEM_ADMIN && record.active) {
      txOrBatch.set(adminMarkerRef, {
        uid: record.uid,
        role: EnterpriseRole.SYSTEM_ADMIN,
        updatedAt: record.updatedAt,
        updatedByUid: record.updatedByUid || 'server',
      });
    } else {
      txOrBatch.delete(adminMarkerRef);
    }
  }

  readonly users: AuthDirectoryRepository = {
    getUserByUid: async (uid) => {
      const snap = await this.db.collection('serverAuthUsers').doc(uid).get();
      return snap.exists ? (snap.data() as ServerUserAssignment) : null;
    },
    getUserByEmail: async (email) => {
      const clean = email.trim().toLowerCase();
      const snap = await this.db
        .collection('serverAuthUsers')
        .where('email', '==', clean)
        .limit(1)
        .get();
      return snap.empty ? null : (snap.docs[0].data() as ServerUserAssignment);
    },
    deleteUserByUid: async (uid) => {
      const batch = this.db.batch();
      batch.delete(this.db.collection('serverAuthUsers').doc(uid));
      batch.delete(this.db.collection('admins').doc(uid));
      await batch.commit();
    },
    listUsers: async (limit = 200) => {
      const snap = await this.db.collection('serverAuthUsers').limit(limit).get();
      return snap.docs.map((d) => d.data() as ServerUserAssignment);
    },
    saveUserAssignment: async (record) => {
      const batch = this.db.batch();
      this.writeUserAndAdminMarkerInBatch(batch, record);
      await batch.commit();
    },
    updateUserAssignment: async (uid, mutator) => {
      return this.db.runTransaction(async (tx) => {
        const userRef = this.db.collection('serverAuthUsers').doc(uid);
        const snap = await tx.get(userRef);
        const prev = snap.exists ? (snap.data() as ServerUserAssignment) : null;
        const next = mutator(prev);
        const versioned: ServerUserAssignment = {
          ...next,
          version: (prev?.version ?? 0) + 1,
        };
        this.writeUserAndAdminMarkerInBatch(tx, versioned);
        return { previous: prev, current: versioned };
      });
    },
    bootstrapFirstAdmin: async (uid, builder) => {
      return this.db.runTransaction(async (tx) => {
        const lockRef = this.db.collection('serverAuthMeta').doc('bootstrapLock');
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists && (lockSnap.data() as { locked?: boolean })?.locked) {
          throw new AuthBootstrapConflictError(
            'Conflict: System Administrator already initialized. Bootstrap endpoint is locked.',
          );
        }

        const adminQuery = this.db
          .collection('serverAuthUsers')
          .where('role', '==', EnterpriseRole.SYSTEM_ADMIN)
          .where('active', '==', true)
          .limit(1);
        const adminSnap = await tx.get(adminQuery);
        if (!adminSnap.empty) {
          throw new AuthBootstrapConflictError(
            'Conflict: System Administrator already initialized. Bootstrap endpoint is locked.',
          );
        }

        const userSnap = await tx.get(this.db.collection('serverAuthUsers').doc(uid));
        const prev = userSnap.exists ? (userSnap.data() as ServerUserAssignment) : null;
        const next = builder(prev);
        const versioned: ServerUserAssignment = {
          ...next,
          version: (prev?.version ?? 0) + 1,
        };
        this.writeUserAndAdminMarkerInBatch(tx, versioned);
        tx.set(lockRef, {
          locked: true,
          bootstrappedUid: versioned.uid,
          bootstrappedAt: versioned.updatedAt,
        });
        return versioned;
      });
    },
    hasSystemAdmin: async () => {
      const lockSnap = await this.db.collection('serverAuthMeta').doc('bootstrapLock').get();
      if (lockSnap.exists && (lockSnap.data() as { locked?: boolean })?.locked) {
        return true;
      }
      const snap = await this.db
        .collection('serverAuthUsers')
        .where('role', '==', EnterpriseRole.SYSTEM_ADMIN)
        .where('active', '==', true)
        .limit(1)
        .get();
      return !snap.empty;
    },
  };

  readonly audits: SecurityAuditRepository = {
    appendEvent: async (event) => {
      const clean = sanitizeAuditEvent(event);
      await this.db.collection('serverSecurityAuditLogs').doc(clean.id).set(clean);
    },
    queryEvents: async (options = {}) => {
      const maxRows = Math.max(1, Math.min(500, options.limit ?? 150));
      let q = this.db.collection('serverSecurityAuditLogs').orderBy('timestamp', 'desc');
      if (options.category) q = q.where('category', '==', options.category);
      if (options.branchId) q = q.where('branchId', '==', options.branchId);
      const snap = await q.limit(maxRows).get();
      let events = snap.docs.map((d) => d.data() as ServerAuthAuditEvent);
      if (options.actorUid) events = events.filter((e) => e.actorUid === options.actorUid);
      if (options.targetUid) events = events.filter((e) => e.targetUid === options.targetUid);
      return events;
    },
  };

  readonly groups: AmuGroupRepository = {
    listGroups: async () => {
      const map = new Map<string, AmuGroup>();
      for (const def of getDefaultBuiltInAmuGroups()) {
        map.set(def.id, cloneAmuGroup(def));
      }
      const snap = await this.db.collection('serverAuthGroups').get();
      for (const docSnap of snap.docs) {
        const g = docSnap.data() as AmuGroup;
        if (g?.id) map.set(g.id, cloneAmuGroup(g));
      }
      return Array.from(map.values());
    },
    getGroupById: async (id) => {
      const snap = await this.db.collection('serverAuthGroups').doc(id).get();
      if (snap.exists) return cloneAmuGroup(snap.data() as AmuGroup);
      const def = getDefaultBuiltInAmuGroups().find((g) => g.id === id);
      return def ? cloneAmuGroup(def) : null;
    },
    saveGroup: async (group) => {
      const clean = cloneAmuGroup(group);
      await this.db.collection('serverAuthGroups').doc(clean.id).set(clean);
      return cloneAmuGroup(clean);
    },
  };
}
