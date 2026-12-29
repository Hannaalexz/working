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
import { getSharedPostgresPool, isPostgresConfigured } from './db/postgresPool.ts';
import { PostgresAuthPersistence } from './postgresAuthAdapter.ts';

export {
  AuthBootstrapConflictError,
  AuthPersistenceUnavailableError,
  FileBackedAuthPersistence,
  FirestoreAdminAuthPersistence,
  InMemoryAuthPersistence,
  PostgresAuthPersistence,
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

  if (configuredStore === 'postgres') {
    if (!isPostgresConfigured(env)) {
      if (!isProd) {
        console.warn(
          '[AMU Auth] AMU_AUTH_STORE=postgres is set without DATABASE_URL; falling back to local file-backed auth store in development.',
        );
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
      return new UnconfiguredFailClosedAuthPersistence(
        'AMU_AUTH_STORE=postgres requires DATABASE_URL to be configured.',
      );
    }
    try {
      return new PostgresAuthPersistence(getSharedPostgresPool(env));
    } catch (err) {
      return new UnconfiguredFailClosedAuthPersistence(
        err instanceof Error ? err.message : 'Invalid PostgreSQL auth storage configuration.',
      );
    }
  }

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

  if (!configuredStore && isPostgresConfigured(env)) {
    try {
      return new PostgresAuthPersistence(getSharedPostgresPool(env));
    } catch (err) {
      return new UnconfiguredFailClosedAuthPersistence(
        err instanceof Error ? err.message : 'Invalid PostgreSQL auth storage configuration.',
      );
    }
  }

  if (isProd) {
    if (hasGcpCredentials) {
      return new FirestoreAdminAuthPersistence(adminApp, firestoreDatabaseId);
    }
    return new UnconfiguredFailClosedAuthPersistence(
      'Production authorization requires persistent server storage (set DATABASE_URL with AMU_AUTH_STORE=postgres, AMU_AUTH_STORE=firestore-admin with GCP credentials, or AMU_AUTH_STORE=file with AMU_AUTH_STORE_DIR).',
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
