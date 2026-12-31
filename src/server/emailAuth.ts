import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import nodemailer from 'nodemailer';
import {
  AuthActionError,
  AuthPersistenceUnavailableError,
  claimFirstAdminIfNoneAsync,
  isExplicitProvisioningRequired,
  recordSecurityAuditEvent,
  resolveServerAuthContextAsync,
  setOwnInitialDepartmentAsync,
  type VerifiedTokenClaims,
} from './authMiddleware.ts';
import {
  getSharedPostgresPool,
  isPostgresConfigured,
  sanitizePostgresError,
} from './db/postgresPool.ts';
import { isValidConfiguredDepartmentId } from './departmentDirectory.ts';
import { workspaceDirectory, writeRecord } from './localCatalog.ts';
import { EnterpriseRole, type AuthContext } from '../types/enterprise.ts';

export const EMAIL_SESSION_TOKEN_PREFIX = 'si_sess_v1.';
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const CODE_RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
const MAX_CODE_ATTEMPTS = 5;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_PATTERN = /^\d{6}$/;

const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
  keylen: 64,
};

interface StoredEmailAccount {
  uid: string;
  email: string;
  displayName: string;
  departmentId: string;
  passwordSalt: string;
  passwordHash: string;
  emailVerified: boolean;
  verifiedAt?: string;
  verificationCodeSalt?: string;
  verificationCodeHash?: string;
  verificationCodeExpiresAt?: string;
  verificationAttempts: number;
  lastCodeSentAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface EmailSessionPayload {
  typ: 'email_session';
  uid: string;
  email: string;
  name: string;
  email_verified: true;
  iat: number;
  exp: number;
  jti: string;
}

export interface EmailAuthSessionUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: true;
}

let ephemeralSigningSecret: Buffer | null = null;
const revokedTokenIds = new Map<string, number>(); // jti -> expiry epoch seconds

function getSigningSecret(env: NodeJS.ProcessEnv = process.env): Buffer {
  const configured = env.AMU_SESSION_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  if (!ephemeralSigningSecret) {
    ephemeralSigningSecret = crypto.randomBytes(32);
  }
  return ephemeralSigningSecret;
}

function accountsFilePath(): string {
  return join(workspaceDirectory(), 'email-accounts.json');
}

function readAccounts(): StoredEmailAccount[] {
  const file = accountsFilePath();
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? (parsed as StoredEmailAccount[]) : [];
  } catch {
    return [];
  }
}

function writeAccounts(accounts: StoredEmailAccount[]): void {
  writeRecord(accountsFilePath(), accounts);
}

interface EmailAccountRow {
  uid: string;
  email: string;
  display_name: string;
  department_id: string;
  password_salt: string;
  password_hash: string;
  email_verified: boolean;
  verified_at: Date | string | null;
  verification_code_salt: string | null;
  verification_code_hash: string | null;
  verification_code_expires_at: Date | string | null;
  verification_attempts: number;
  last_code_sent_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapEmailAccountRow(row: EmailAccountRow): StoredEmailAccount {
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    departmentId: row.department_id,
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    emailVerified: Boolean(row.email_verified),
    ...(row.verified_at ? { verifiedAt: toIsoString(row.verified_at) } : {}),
    ...(row.verification_code_salt ? { verificationCodeSalt: row.verification_code_salt } : {}),
    ...(row.verification_code_hash ? { verificationCodeHash: row.verification_code_hash } : {}),
    ...(row.verification_code_expires_at
      ? { verificationCodeExpiresAt: toIsoString(row.verification_code_expires_at) }
      : {}),
    verificationAttempts: Number(row.verification_attempts) || 0,
    ...(row.last_code_sent_at ? { lastCodeSentAt: toIsoString(row.last_code_sent_at) } : {}),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function shouldUsePostgresEmailStore(env: NodeJS.ProcessEnv = process.env): boolean {
  const configured = (env.AMU_AUTH_STORE || '').trim().toLowerCase();
  if (configured === 'file' || configured === 'memory-test' || configured === 'firestore-admin') {
    return false;
  }
  return isPostgresConfigured(env);
}

async function findAccountByEmail(
  email: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<StoredEmailAccount | null> {
  if (!shouldUsePostgresEmailStore(env)) {
    const accounts = readAccounts();
    return accounts.find((a) => a.email === email) ?? null;
  }
  try {
    const pool = getSharedPostgresPool(env);
    const res = await pool.query<EmailAccountRow>(
      'SELECT * FROM amu_email_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email],
    );
    return res.rows[0] ? mapEmailAccountRow(res.rows[0]) : null;
  } catch (err) {
    throw new AuthPersistenceUnavailableError(
      `Account storage unavailable: ${sanitizePostgresError(err)}`,
    );
  }
}

async function saveEmailAccount(
  record: StoredEmailAccount,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (!shouldUsePostgresEmailStore(env)) {
    const accounts = readAccounts();
    const idx = accounts.findIndex((a) => a.email === record.email);
    const next = [...accounts];
    if (idx >= 0) next[idx] = record;
    else next.push(record);
    writeAccounts(next);
    return;
  }
  try {
    const pool = getSharedPostgresPool(env);
    await pool.query(
      `INSERT INTO amu_email_accounts (
         uid, email, display_name, department_id, password_salt, password_hash,
         email_verified, verified_at, verification_code_salt, verification_code_hash,
         verification_code_expires_at, verification_attempts, last_code_sent_at,
         created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (email) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         department_id = EXCLUDED.department_id,
         password_salt = EXCLUDED.password_salt,
         password_hash = EXCLUDED.password_hash,
         email_verified = EXCLUDED.email_verified,
         verified_at = EXCLUDED.verified_at,
         verification_code_salt = EXCLUDED.verification_code_salt,
         verification_code_hash = EXCLUDED.verification_code_hash,
         verification_code_expires_at = EXCLUDED.verification_code_expires_at,
         verification_attempts = EXCLUDED.verification_attempts,
         last_code_sent_at = EXCLUDED.last_code_sent_at,
         updated_at = EXCLUDED.updated_at`,
      [
        record.uid,
        record.email,
        record.displayName,
        record.departmentId,
        record.passwordSalt,
        record.passwordHash,
        Boolean(record.emailVerified),
        record.verifiedAt ?? null,
        record.verificationCodeSalt ?? null,
        record.verificationCodeHash ?? null,
        record.verificationCodeExpiresAt ?? null,
        record.verificationAttempts,
        record.lastCodeSentAt ?? null,
        record.createdAt,
        record.updatedAt,
      ],
    );
  } catch (err) {
    throw new AuthPersistenceUnavailableError(
      `Could not save account record: ${sanitizePostgresError(err)}`,
    );
  }
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function derivePasswordHash(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      Buffer.from(saltHex, 'hex'),
      SCRYPT_PARAMS.keylen,
      { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = crypto.randomBytes(16).toString('hex');
  const hashBuf = await derivePasswordHash(password, salt);
  return { salt, hash: hashBuf.toString('hex') };
}

async function verifyPassword(password: string, saltHex: string, expectedHashHex: string): Promise<boolean> {
  try {
    const actual = await derivePasswordHash(password, saltHex);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const DUMMY_SALT = '00112233445566778899aabbccddeeff';
const DUMMY_HASH = '00'.repeat(64);

function hashVerificationCode(email: string, code: string, saltHex: string): string {
  return crypto
    .createHash('sha256')
    .update(`${saltHex}:${email}:${code}`, 'utf8')
    .digest('hex');
}

function verifyHashedCode(
  email: string,
  candidateCode: string,
  saltHex: string | undefined,
  expectedHashHex: string | undefined,
): boolean {
  if (!saltHex || !expectedHashHex) return false;
  const actualHex = hashVerificationCode(email, candidateCode, saltHex);
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function generateSixDigitCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

function pruneRevokedTokens(nowSeconds: number): void {
  if (revokedTokenIds.size < 200) return;
  for (const [jti, exp] of revokedTokenIds.entries()) {
    if (exp <= nowSeconds) revokedTokenIds.delete(jti);
  }
}

export function isEmailSessionToken(token: string): boolean {
  return typeof token === 'string' && token.startsWith(EMAIL_SESSION_TOKEN_PREFIX);
}

export function issueEmailSessionToken(
  user: EmailAuthSessionUser,
  env: NodeJS.ProcessEnv = process.env,
): { token: string; expiresAt: string } {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expSeconds = nowSeconds + SESSION_TTL_SECONDS;
  const payload: EmailSessionPayload = {
    typ: 'email_session',
    uid: user.uid,
    email: user.email,
    name: user.displayName,
    email_verified: true,
    iat: nowSeconds,
    exp: expSeconds,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `${EMAIL_SESSION_TOKEN_PREFIX}${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(signingInput, 'utf8')
    .digest('base64url');
  return {
    token: `${signingInput}.${signature}`,
    expiresAt: new Date(expSeconds * 1000).toISOString(),
  };
}

export function verifyEmailSessionToken(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): VerifiedTokenClaims {
  if (!isEmailSessionToken(token)) {
    throw new Error('Not an email session token.');
  }
  const rest = token.slice(EMAIL_SESSION_TOKEN_PREFIX.length);
  const dotIdx = rest.indexOf('.');
  if (dotIdx <= 0 || dotIdx === rest.length - 1) {
    throw new Error('Malformed session token.');
  }
  const encodedPayload = rest.slice(0, dotIdx);
  const providedSig = rest.slice(dotIdx + 1);
  if (providedSig.includes('.')) {
    throw new Error('Malformed session token.');
  }

  const signingInput = `${EMAIL_SESSION_TOKEN_PREFIX}${encodedPayload}`;
  const expectedSigBuf = crypto
    .createHmac('sha256', getSigningSecret(env))
    .update(signingInput, 'utf8')
    .digest();
  const providedSigBuf = Buffer.from(providedSig, 'base64url');
  if (
    expectedSigBuf.length !== providedSigBuf.length ||
    !crypto.timingSafeEqual(expectedSigBuf, providedSigBuf)
  ) {
    throw new Error('Invalid session token signature.');
  }

  const payload = JSON.parse(
    Buffer.from(encodedPayload, 'base64url').toString('utf8'),
  ) as Partial<EmailSessionPayload>;
  const nowSeconds = Math.floor(Date.now() / 1000);
  pruneRevokedTokens(nowSeconds);

  if (
    payload.typ !== 'email_session' ||
    typeof payload.uid !== 'string' ||
    !payload.uid ||
    typeof payload.email !== 'string' ||
    !payload.email ||
    payload.email_verified !== true ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSeconds ||
    typeof payload.jti !== 'string' ||
    !payload.jti
  ) {
    throw new Error('Expired or invalid session token claims.');
  }

  if (revokedTokenIds.has(payload.jti)) {
    throw new Error('Session token has been revoked.');
  }

  return {
    uid: payload.uid,
    email: payload.email,
    email_verified: true,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : payload.email.split('@')[0],
  };
}

export function revokeEmailSessionToken(token: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!isEmailSessionToken(token)) return;
  try {
    verifyEmailSessionToken(token, env);
    const rest = token.slice(EMAIL_SESSION_TOKEN_PREFIX.length);
    const encodedPayload = rest.slice(0, rest.indexOf('.'));
    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as Partial<EmailSessionPayload>;
    if (typeof payload.jti === 'string' && typeof payload.exp === 'number') {
      revokedTokenIds.set(payload.jti, payload.exp);
    }
  } catch {
    // Ignore invalid/already-expired tokens on logout
  }
}

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.SMTP_HOST?.trim() &&
      (env.SMTP_FROM?.trim() || env.SMTP_USER?.trim()),
  );
}

export function isEmailVerificationSmtpRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.AMU_EMAIL_VERIFICATION_ENABLED || '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

async function sendVerificationEmail(params: {
  to: string;
  displayName: string;
  code: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ delivered: boolean; mode: 'smtp' | 'preview' | 'unconfigured'; error?: string }> {
  const env = params.env ?? process.env;
  if (!isSmtpConfigured(env)) {
    if (isEmailVerificationSmtpRequired(env)) {
      return {
        delivered: false,
        mode: 'unconfigured',
        error:
          'Email delivery is not configured on the server. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in your server environment.',
      };
    }
    return { delivered: true, mode: 'preview' };
  }

  const host = env.SMTP_HOST!.trim();
  const port = Number(env.SMTP_PORT || 587) || 587;
  const secure = (env.SMTP_SECURE || '').trim().toLowerCase() === 'true' || port === 465;
  const user = env.SMTP_USER?.trim() || '';
  const pass = env.SMTP_PASS || '';
  const from = env.SMTP_FROM?.trim() || user;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user ? { auth: { user, pass } } : {}),
  });

  const safeName = params.displayName.replace(/[<>&"']/g, '');
  const subject = 'Your Sales Intelligence verification code';
  const text = `Hello ${safeName},\n\nYour email verification code is: ${params.code}\n\nThis code expires in 10 minutes. If you did not request an account, you can ignore this email.\n`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; color: #1e293b;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">Verify your email</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6;">
        Hello ${safeName}, enter the 6-digit verification code below to finish creating your Sales Intelligence account:
      </p>
      <div style="background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px; text-align: center; font-size: 28px; font-weight: 700; letter-spacing: 0.3em; color: #0f172a; margin: 20px 0;">
        ${params.code}
      </div>
      <p style="margin: 0; font-size: 12px; color: #64748b; line-height: 1.5;">
        This code expires in 10 minutes. If you did not request this account, you can safely ignore this message.
      </p>
    </div>
  `;

  try {
    await transporter.sendMail({ from, to: params.to, subject, text, html });
    return { delivered: true, mode: 'smtp' };
  } catch (err) {
    console.error('SMTP verification email delivery failed:', err instanceof Error ? err.message : 'unknown error');
    return {
      delivered: false,
      mode: 'smtp',
      error: 'We could not send the verification email. Please verify your SMTP configuration or try again shortly.',
    };
  }
}

export type EmailAuthResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; code?: string; email?: string };

export async function registerEmailAccount(
  input: {
    email?: unknown;
    password?: unknown;
    displayName?: unknown;
    departmentId?: unknown;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<
  EmailAuthResult<{
    status: 'VERIFICATION_REQUIRED';
    email: string;
    deliveryMode: 'smtp' | 'preview';
    expiresInSeconds: number;
    cooldownSeconds: number;
    previewCode?: string;
  }>
> {
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';
  const rawName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  const departmentId = typeof input.departmentId === 'string' ? input.departmentId.trim() : '';

  if (!email || !EMAIL_PATTERN.test(email) || email.length > 160) {
    return { ok: false, status: 400, error: 'Enter a valid work email address.' };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, status: 400, error: 'Password is too long.' };
  }
  if (!isValidConfiguredDepartmentId(departmentId)) {
    return {
      ok: false,
      status: 400,
      error: 'Please select a valid active department group before creating your account.',
    };
  }

  const displayName = (rawName || email.split('@')[0] || 'User').slice(0, 120);
  let existing: StoredEmailAccount | null;
  try {
    existing = await findAccountByEmail(email, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (existing?.emailVerified) {
    return {
      ok: false,
      status: 409,
      code: 'EMAIL_ALREADY_EXISTS',
      error: 'An account with this email already exists. Sign in instead.',
    };
  }

  if (existing?.lastCodeSentAt) {
    const elapsed = nowMs - Date.parse(existing.lastCodeSentAt);
    if (elapsed >= 0 && elapsed < CODE_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((CODE_RESEND_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        status: 429,
        code: 'RESEND_COOLDOWN',
        email,
        error: `A verification code was just sent. Please wait ${waitSeconds}s before requesting another.`,
      };
    }
  }

  const { salt: passwordSalt, hash: passwordHash } = await hashPassword(password);
  const code = generateSixDigitCode();
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashVerificationCode(email, code, codeSalt);
  const expiresAtIso = new Date(nowMs + CODE_TTL_MS).toISOString();

  const delivery = await sendVerificationEmail({ to: email, displayName, code, env });
  if (!delivery.delivered || delivery.mode === 'unconfigured') {
    return {
      ok: false,
      status: delivery.mode === 'unconfigured' ? 503 : 502,
      error: delivery.error || 'Could not send verification email right now.',
    };
  }

  const record: StoredEmailAccount = existing
    ? {
        ...existing,
        displayName,
        departmentId,
        passwordSalt,
        passwordHash,
        verificationCodeSalt: codeSalt,
        verificationCodeHash: codeHash,
        verificationCodeExpiresAt: expiresAtIso,
        verificationAttempts: 0,
        lastCodeSentAt: nowIso,
        updatedAt: nowIso,
      }
    : {
        uid: `email_${crypto.randomBytes(12).toString('hex')}`,
        email,
        displayName,
        departmentId,
        passwordSalt,
        passwordHash,
        emailVerified: false,
        verificationCodeSalt: codeSalt,
        verificationCodeHash: codeHash,
        verificationCodeExpiresAt: expiresAtIso,
        verificationAttempts: 0,
        lastCodeSentAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

  try {
    await saveEmailAccount(record, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }

  await recordSecurityAuditEvent({
    actorUid: record.uid,
    actorEmail: email,
    actorRole: 'Unauthenticated',
    category: 'AUTH',
    action: 'EMAIL_SIGNUP_CODE_SENT',
    outcome: 'SUCCESS',
    path: '/api/auth/email/register',
    resourceId: record.uid,
    branchId: departmentId,
    detail: `Issued email verification code (${delivery.mode}).`,
  });

  return {
    ok: true,
    status: 201,
    data: {
      status: 'VERIFICATION_REQUIRED',
      email,
      deliveryMode: delivery.mode,
      expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
      cooldownSeconds: Math.round(CODE_RESEND_COOLDOWN_MS / 1000),
      ...(delivery.mode === 'preview' ? { previewCode: code } : {}),
    },
  };
}

export async function resendEmailVerificationCode(
  input: { email?: unknown },
  env: NodeJS.ProcessEnv = process.env,
): Promise<
  EmailAuthResult<{
    status: 'VERIFICATION_REQUIRED';
    email: string;
    deliveryMode: 'smtp' | 'preview';
    expiresInSeconds: number;
    cooldownSeconds: number;
    previewCode?: string;
  }>
> {
  const email = normalizeEmail(input.email);
  if (!email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, status: 400, error: 'Enter a valid email address.' };
  }

  let existing: StoredEmailAccount | null;
  try {
    existing = await findAccountByEmail(email, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }
  const smtpReady = isSmtpConfigured(env);

  if (!existing || existing.emailVerified) {
    // Generic response avoids account enumeration
    return {
      ok: true,
      status: 200,
      data: {
        status: 'VERIFICATION_REQUIRED',
        email,
        deliveryMode: smtpReady ? 'smtp' : 'preview',
        expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
        cooldownSeconds: Math.round(CODE_RESEND_COOLDOWN_MS / 1000),
      },
    };
  }

  const nowMs = Date.now();
  if (existing.lastCodeSentAt) {
    const elapsed = nowMs - Date.parse(existing.lastCodeSentAt);
    if (elapsed >= 0 && elapsed < CODE_RESEND_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((CODE_RESEND_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        status: 429,
        code: 'RESEND_COOLDOWN',
        error: `Please wait ${waitSeconds}s before requesting a new code.`,
      };
    }
  }

  const code = generateSixDigitCode();
  const codeSalt = crypto.randomBytes(16).toString('hex');
  const codeHash = hashVerificationCode(email, code, codeSalt);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + CODE_TTL_MS).toISOString();

  const delivery = await sendVerificationEmail({
    to: email,
    displayName: existing.displayName,
    code,
    env,
  });
  if (!delivery.delivered || delivery.mode === 'unconfigured') {
    return {
      ok: false,
      status: delivery.mode === 'unconfigured' ? 503 : 502,
      error: delivery.error || 'Could not resend verification email right now.',
    };
  }

  try {
    await saveEmailAccount(
      {
        ...existing,
        verificationCodeSalt: codeSalt,
        verificationCodeHash: codeHash,
        verificationCodeExpiresAt: expiresAtIso,
        verificationAttempts: 0,
        lastCodeSentAt: nowIso,
        updatedAt: nowIso,
      },
      env,
    );
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }

  return {
    ok: true,
    status: 200,
    data: {
      status: 'VERIFICATION_REQUIRED',
      email,
      deliveryMode: delivery.mode,
      expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
      cooldownSeconds: Math.round(CODE_RESEND_COOLDOWN_MS / 1000),
      ...(delivery.mode === 'preview' ? { previewCode: code } : {}),
    },
  };
}

async function resolveSessionForVerifiedAccount(
  account: StoredEmailAccount,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  token: string;
  expiresAt: string;
  user: EmailAuthSessionUser;
  authContext: AuthContext;
}> {
  const claims: VerifiedTokenClaims = {
    uid: account.uid,
    email: account.email,
    email_verified: true,
    name: account.displayName,
  };

  let authContext: AuthContext;
  if (!isExplicitProvisioningRequired(env)) {
    // Attempt to resolve first so pre-provisioned/invited records or existing assignments are preserved.
    authContext = await resolveServerAuthContextAsync(claims, env);
    if (authContext.role !== EnterpriseRole.SYSTEM_ADMIN) {
      const promoted = await claimFirstAdminIfNoneAsync({
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        preferredBranchId: account.departmentId,
        env,
      });
      if (promoted) {
        authContext = await resolveServerAuthContextAsync(claims, env);
      }
    }
    if (!authContext.allowAllBranches && !authContext.departmentSelected && account.departmentId) {
      try {
        await setOwnInitialDepartmentAsync({
          uid: account.uid,
          email: account.email,
          displayName: account.displayName,
          departmentId: account.departmentId,
        });
        authContext = await resolveServerAuthContextAsync(claims, env);
      } catch (err) {
        if (!(err instanceof AuthActionError && err.statusCode === 409)) {
          throw err;
        }
      }
    }
  } else {
    authContext = await resolveServerAuthContextAsync(claims, env);
  }

  if (!authContext.active) {
    throw new AuthActionError('Forbidden: Enterprise account is deactivated.', 403);
  }

  const user: EmailAuthSessionUser = {
    uid: account.uid,
    email: account.email,
    displayName: authContext.displayName || account.displayName,
    emailVerified: true,
  };
  const { token, expiresAt } = issueEmailSessionToken(user, env);
  return { token, expiresAt, user, authContext };
}

export async function verifyEmailAccountCode(
  input: { email?: unknown; code?: unknown },
  env: NodeJS.ProcessEnv = process.env,
): Promise<
  EmailAuthResult<{
    token: string;
    expiresAt: string;
    user: EmailAuthSessionUser;
    authContext: AuthContext;
  }>
> {
  const email = normalizeEmail(input.email);
  const code = typeof input.code === 'string' ? input.code.replace(/\s+/g, '') : '';

  if (!email || !EMAIL_PATTERN.test(email)) {
    return { ok: false, status: 400, error: 'Enter a valid email address.' };
  }
  if (!CODE_PATTERN.test(code)) {
    return { ok: false, status: 400, error: 'Enter the 6-digit verification code.' };
  }

  let account: StoredEmailAccount | null;
  try {
    account = await findAccountByEmail(email, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }
  if (!account) {
    return { ok: false, status: 400, error: 'Invalid or expired verification code.' };
  }

  if (account.emailVerified) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_VERIFIED',
      error: 'This email is already verified. Please sign in with your password.',
    };
  }

  if (
    !account.verificationCodeHash ||
    !account.verificationCodeSalt ||
    !account.verificationCodeExpiresAt
  ) {
    return {
      ok: false,
      status: 400,
      code: 'CODE_EXPIRED',
      error: 'No active verification code found. Click Resend code to receive a new one.',
    };
  }

  if (Date.parse(account.verificationCodeExpiresAt) <= Date.now()) {
    return {
      ok: false,
      status: 400,
      code: 'CODE_EXPIRED',
      error: 'This verification code has expired. Click Resend code for a new one.',
    };
  }

  if (account.verificationAttempts >= MAX_CODE_ATTEMPTS) {
    return {
      ok: false,
      status: 429,
      code: 'TOO_MANY_ATTEMPTS',
      error: 'Too many incorrect attempts. Click Resend code to get a fresh verification code.',
    };
  }

  const matches = verifyHashedCode(
    email,
    code,
    account.verificationCodeSalt,
    account.verificationCodeHash,
  );

  if (!matches) {
    const nextAttempts = account.verificationAttempts + 1;
    const exhausted = nextAttempts >= MAX_CODE_ATTEMPTS;
    try {
      await saveEmailAccount(
        {
          ...account,
          verificationAttempts: nextAttempts,
          ...(exhausted
            ? {
                verificationCodeHash: undefined,
                verificationCodeSalt: undefined,
                verificationCodeExpiresAt: undefined,
              }
            : {}),
          updatedAt: new Date().toISOString(),
        },
        env,
      );
    } catch (err) {
      if (err instanceof AuthPersistenceUnavailableError) {
        return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
      }
      throw err;
    }
    const remaining = Math.max(0, MAX_CODE_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      status: exhausted ? 429 : 400,
      code: exhausted ? 'TOO_MANY_ATTEMPTS' : 'INVALID_CODE',
      error: exhausted
        ? 'Too many incorrect attempts. Click Resend code to get a fresh verification code.'
        : `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  const nowIso = new Date().toISOString();
  const verifiedAccount: StoredEmailAccount = {
    ...account,
    emailVerified: true,
    verifiedAt: nowIso,
    verificationCodeHash: undefined,
    verificationCodeSalt: undefined,
    verificationCodeExpiresAt: undefined,
    verificationAttempts: 0,
    updatedAt: nowIso,
  };
  try {
    await saveEmailAccount(verifiedAccount, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }

  try {
    const session = await resolveSessionForVerifiedAccount(verifiedAccount, env);
    await recordSecurityAuditEvent({
      actorUid: verifiedAccount.uid,
      actorEmail: verifiedAccount.email,
      actorRole: session.authContext.role,
      category: 'AUTH',
      action: 'EMAIL_VERIFIED_LOGIN',
      outcome: 'SUCCESS',
      path: '/api/auth/email/verify',
      resourceId: verifiedAccount.uid,
      branchId: session.authContext.branchId,
      detail: 'Email verified via 6-digit code and session issued.',
    });
    return { ok: true, status: 200, data: session };
  } catch (err) {
    if (err instanceof AuthActionError) {
      return { ok: false, status: err.statusCode, error: err.message };
    }
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: err.message };
    }
    console.error('Failed to finalize verified email session:', err);
    return { ok: false, status: 500, error: 'Email verified, but workspace sign-in failed. Please sign in.' };
  }
}

export async function loginEmailAccount(
  input: { email?: unknown; password?: unknown },
  env: NodeJS.ProcessEnv = process.env,
): Promise<
  EmailAuthResult<{
    token: string;
    expiresAt: string;
    user: EmailAuthSessionUser;
    authContext: AuthContext;
  }>
> {
  const email = normalizeEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';

  if (!email || !password) {
    return { ok: false, status: 400, error: 'Enter both your work email address and password.' };
  }

  let account: StoredEmailAccount | null;
  try {
    account = await findAccountByEmail(email, env);
  } catch (err) {
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: 'Account service is temporarily unavailable. Please try again shortly.' };
    }
    throw err;
  }

  if (!account) {
    // Perform dummy scrypt work to reduce email timing enumeration
    await verifyPassword(password, DUMMY_SALT, DUMMY_HASH);
    return { ok: false, status: 401, error: 'Invalid work email or password.' };
  }

  const valid = await verifyPassword(password, account.passwordSalt, account.passwordHash);
  if (!valid) {
    await recordSecurityAuditEvent({
      actorUid: account.uid,
      actorEmail: email,
      actorRole: 'Unauthenticated',
      category: 'AUTH',
      action: 'EMAIL_LOGIN_FAILED',
      outcome: 'DENIED',
      path: '/api/auth/email/login',
      resourceId: account.uid,
      detail: 'Incorrect password on email sign-in.',
    });
    return { ok: false, status: 401, error: 'Invalid work email or password.' };
  }

  if (!account.emailVerified) {
    return {
      ok: false,
      status: 403,
      code: 'EMAIL_NOT_VERIFIED',
      email: account.email,
      error: 'Please verify your email address with your 6-digit code before signing in.',
    };
  }

  try {
    const session = await resolveSessionForVerifiedAccount(account, env);
    await recordSecurityAuditEvent({
      actorUid: account.uid,
      actorEmail: account.email,
      actorRole: session.authContext.role,
      category: 'AUTH',
      action: 'EMAIL_LOGIN_SUCCESS',
      outcome: 'SUCCESS',
      path: '/api/auth/email/login',
      resourceId: account.uid,
      branchId: session.authContext.branchId,
      detail: 'Email/password sign-in succeeded.',
    });
    return { ok: true, status: 200, data: session };
  } catch (err) {
    if (err instanceof AuthActionError) {
      return { ok: false, status: err.statusCode, error: err.message };
    }
    if (err instanceof AuthPersistenceUnavailableError) {
      return { ok: false, status: 503, error: err.message };
    }
    console.error('Email login session resolution failed:', err);
    return { ok: false, status: 503, error: 'Unable to sign you in right now. Please try again.' };
  }
}

export function registerEmailAuthRoutes(
  app: Express,
  options?: { limiter?: RequestHandler },
): void {
  const emailAuthLimiter =
    options?.limiter ??
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 40,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many authentication attempts. Please wait a few minutes and try again.' },
    });

  const codeVerifyLimiter =
    options?.limiter ??
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 25,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many verification attempts. Please wait a few minutes and try again.' },
    });

  app.post('/api/auth/email/register', emailAuthLimiter, async (req, res) => {
    const result = await registerEmailAccount(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
        ...(result.email ? { email: result.email } : {}),
      });
      return;
    }
    res.status(result.status).json(result.data);
  });

  app.post('/api/auth/email/resend', emailAuthLimiter, async (req, res) => {
    const result = await resendEmailVerificationCode(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
      });
      return;
    }
    res.status(result.status).json(result.data);
  });

  app.post('/api/auth/email/verify', codeVerifyLimiter, async (req, res) => {
    const result = await verifyEmailAccountCode(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
      });
      return;
    }
    res.status(result.status).json(result.data);
  });

  app.post('/api/auth/email/login', emailAuthLimiter, async (req, res) => {
    const result = await loginEmailAccount(req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
        ...(result.email ? { email: result.email } : {}),
      });
      return;
    }
    res.status(result.status).json(result.data);
  });

  app.post('/api/auth/email/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      revokeEmailSessionToken(authHeader.slice('Bearer '.length).trim());
    }
    res.json({ ok: true });
  });
}

export function resetEmailAccountsFileForTests(): void {
  writeAccounts([]);
}
