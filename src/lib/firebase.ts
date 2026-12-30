import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { ApiRequestError, createAuthenticatedApiClient } from './apiClient.ts';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleAuthProvider = new GoogleAuthProvider();

export interface EmailSessionUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: true;
  provider: 'email';
}

export interface EmailRegisterResponse {
  status: 'VERIFICATION_REQUIRED';
  email: string;
  deliveryMode: 'smtp' | 'preview';
  expiresInSeconds: number;
  cooldownSeconds: number;
  previewCode?: string;
}

export interface EmailAuthSessionResponse {
  token: string;
  expiresAt: string;
  user: {
    uid: string;
    email: string;
    displayName: string;
    emailVerified: true;
  };
  authContext: import('../types/enterprise.ts').AuthContext;
}

export class EmailAuthApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly email?: string;

  constructor(status: number, message: string, code?: string, email?: string) {
    super(message);
    this.name = 'EmailAuthApiError';
    this.status = status;
    this.code = code;
    this.email = email;
  }
}

// Held strictly in JS module memory (never localStorage or sessionStorage).
let activeEmailSession: { token: string; user: EmailSessionUser } | null = null;

export function getActiveEmailSessionUser(): EmailSessionUser | null {
  return activeEmailSession?.user ?? null;
}

export function setActiveEmailSession(token: string, user: Omit<EmailSessionUser, 'provider'>): EmailSessionUser {
  const sessionUser: EmailSessionUser = { ...user, provider: 'email' };
  activeEmailSession = { token, user: sessionUser };
  return sessionUser;
}

export function clearActiveEmailSession(): void {
  activeEmailSession = null;
}

export function getActiveAuthUid(): string | null {
  return activeEmailSession?.user.uid ?? auth.currentUser?.uid ?? null;
}

export async function getActiveAuthToken(forceRefresh = false): Promise<string> {
  if (activeEmailSession?.token) {
    return activeEmailSession.token;
  }
  const user = auth.currentUser;
  if (!user) {
    throw new ApiRequestError(401, 'UNAUTHENTICATED', 'Authentication required. Please sign in.');
  }
  return user.getIdToken(forceRefresh);
}

async function postEmailAuth<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error.trim()
        : 'Unable to complete authentication request. Please try again.';
    throw new EmailAuthApiError(
      res.status,
      message,
      typeof payload?.code === 'string' ? payload.code : undefined,
      typeof payload?.email === 'string' ? payload.email : undefined,
    );
  }
  return payload as T;
}

export const registerWithEmailCode = (params: {
  email: string;
  password: string;
  displayName?: string;
  departmentId: string;
}) => postEmailAuth<EmailRegisterResponse>('/api/auth/email/register', params);

export const resendEmailCode = (email: string) =>
  postEmailAuth<EmailRegisterResponse>('/api/auth/email/resend', { email });

export async function verifyEmailCode(email: string, code: string): Promise<EmailAuthSessionResponse> {
  const session = await postEmailAuth<EmailAuthSessionResponse>('/api/auth/email/verify', { email, code });
  setActiveEmailSession(session.token, session.user);
  return session;
}

export async function signInWithEmailSession(
  email: string,
  password: string,
): Promise<EmailAuthSessionResponse> {
  const session = await postEmailAuth<EmailAuthSessionResponse>('/api/auth/email/login', { email, password });
  setActiveEmailSession(session.token, session.user);
  return session;
}

export const signInWithGoogle = () => {
  clearActiveEmailSession();
  return signInWithPopup(auth, googleAuthProvider);
};
export const signInWithEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email.trim(), password);
export async function registerWithEmail(email: string, password: string, displayName?: string) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName && displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
  }
  await sendEmailVerification(cred.user).catch(() => {});
  return cred;
}
export const sendVerificationEmailForCurrentUser = async () => {
  if (auth.currentUser) {
    await sendEmailVerification(auth.currentUser);
  }
};
export const logOut = async () => {
  const tokenToRevoke = activeEmailSession?.token ?? null;
  clearActiveEmailSession();
  if (tokenToRevoke) {
    void fetch('/api/auth/email/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenToRevoke}` },
    }).catch(() => {});
  }
  if (auth.currentUser) {
    await signOut(auth);
  }
};

export { ApiRequestError };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: getActiveAuthUid(),
      email: activeEmailSession?.user.email ?? auth.currentUser?.email,
      emailVerified: activeEmailSession ? true : auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function checkAuthenticatedFirestoreConnection(): Promise<boolean> {
  if (!auth.currentUser?.emailVerified) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore offline check: Please verify Firebase configuration.');
    }
    return false;
  }
}

const authenticatedClient = createAuthenticatedApiClient({
  waitForReady: () => (activeEmailSession ? Promise.resolve() : auth.authStateReady()),
  hasUser: () => Boolean(activeEmailSession || auth.currentUser),
  getIdToken: (forceRefresh = false) => getActiveAuthToken(forceRefresh),
});

export const authFetch = authenticatedClient.authFetch;
export const apiRequestJson = authenticatedClient.apiRequestJson;

