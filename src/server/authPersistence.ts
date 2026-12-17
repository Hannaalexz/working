import path from 'node:path';
import type { App as FirebaseAdminApp } from 'firebase-admin/app';
import {
  AuthBootstrapConflictError,
  AuthPersistenceUnavailableError,
  FileBackedAuthPersistence,
  InMemoryAuthPersistence,
  UnconfiguredFailClosedAuthPersistence,
  type AuthDirectoryRepository,
  type AuthPersistenceBundle,
  type AuthStoreBackendKind,
  type SecurityAuditRepository,
  type ServerAuthAuditEvent,
  type ServerUserAssignment,
} from './authRepository.ts';
import { FirestoreAdminAuthPersistence } from './firestoreAuthAdapter.ts';

export {
  AuthBootstrapConflictError,
  AuthPersistenceUnavailableError,
  FileBackedAuthPersistence,
  FirestoreAdminAuthPersistence,
  InMemoryAuthPersistence,
  UnconfiguredFailClosedAuthPersistence,
  type AuthDirectoryRepository,
  type AuthPersistenceBundle,
  type AuthStoreBackendKind,
  type SecurityAuditRepository,
  type ServerAuthAuditEvent,
  type ServerUserAssignment,
};

export function createDefaultAuthPersistenceBundle(
  adminApp: FirebaseAdminApp,
  firestoreDatabaseId: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): AuthPersistenceBundle {
  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const configuredStore = (env.AMU_AUTH_STORE || '').trim().toLowerCase();
  const hasGcpCredentials = Boolean(
    (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim() ||
      (env.K_SERVICE || '').trim() ||
      (env.FIRESTORE_EMULATOR_HOST || '').trim(),
  );
  const explicitDir = (env.AMU_AUTH_STORE_DIR || '').trim();

  if (configuredStore === 'firestore-admin') {
    if (!hasGcpCredentials) {
      return new UnconfiguredFailClosedAuthPersistence(
        'Persistent Firestore authorization store requires Firebase Admin / GCP ADC credentials (GOOGLE_APPLICATION_CREDENTIALS or Cloud Run service account with Cloud Datastore User IAM).',
      );
    }
    return new FirestoreAdminAuthPersistence(adminApp, firestoreDatabaseId);
  }

  if (configuredStore === 'file') {
    if (isProd && !explicitDir) {
      return new UnconfiguredFailClosedAuthPersistence(
        'AMU_AUTH_STORE=file in production requires an explicit AMU_AUTH_STORE_DIR.',
      );
    }
    try {
      return new FileBackedAuthPersistence(
        explicitDir || path.join(process.cwd(), '.amu-server-data'),
      );
    } catch (err) {
      return new UnconfiguredFailClosedAuthPersistence(
        err instanceof Error ? err.message : 'Invalid file auth storage configuration.',
      );
    }
  }

  if (configuredStore === 'memory-test' && !isProd) {
    return new InMemoryAuthPersistence();
  }

  if (isProd) {
    if (hasGcpCredentials) {
      return new FirestoreAdminAuthPersistence(adminApp, firestoreDatabaseId);
    }
    return new UnconfiguredFailClosedAuthPersistence(
      'Production authorization requires persistent server storage (set AMU_AUTH_STORE=firestore-admin with GCP credentials, or AMU_AUTH_STORE=file with AMU_AUTH_STORE_DIR).',
    );
  }

  try {
    return new FileBackedAuthPersistence(
      explicitDir || path.join(process.cwd(), '.amu-server-data'),
    );
  } catch (err) {
    return new UnconfiguredFailClosedAuthPersistence(
      err instanceof Error ? err.message : 'Invalid file auth storage configuration.',
    );
  }
}
