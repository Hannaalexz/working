import type { DataSourceMode } from '../types/enterprise.ts';

export type OdooAuthMethod = 'jsonrpc-apikey' | 'jsonrpc-password';

export interface OdooCustomModelOverrides {
  assetModel: string | null;
  serviceModel: string | null;
  replenishmentModel: string | null;
}

export interface OdooRuntimeConfig {
  mode: DataSourceMode;
  baseUrl: string;
  db: string;
  username: string;
  secret: string;
  authMethod: OdooAuthMethod;
  timeoutMs: number;
  maxRetries: number;
  customModels: OdooCustomModelOverrides;
}

export interface OdooConfigInspection {
  mode: DataSourceMode;
  configPresent: boolean;
  missingEnvVars: string[];
  validationErrors: string[];
  authMethod: OdooAuthMethod | 'none';
  timeoutMs: number;
  maxRetries: number;
  customModels: OdooCustomModelOverrides;
}

export class OdooConfigError extends Error {
  readonly code = 'CONFIG_MISSING';
  readonly retryable = false;
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'OdooConfigError';
  }
}

const DEFAULT_TIMEOUT_MS = 8000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 30000;
const DEFAULT_MAX_RETRIES = 1;
const MAX_ALLOWED_RETRIES = 3;

export function resolveDataSourceMode(env: NodeJS.ProcessEnv = process.env): DataSourceMode {
  const raw = (env.AMU_DATA_SOURCE_MODE || 'synthetic-demo').trim().toLowerCase();
  if (raw === 'synthetic-demo' || raw === '') return 'synthetic-demo';
  if (raw === 'odoo-readonly') return 'odoo-readonly';
  throw new OdooConfigError(
    `Unsupported AMU_DATA_SOURCE_MODE '${raw}'. Allowed values are 'synthetic-demo' or 'odoo-readonly'.`,
  );
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.round(parsed)));
}

function validateOdooBaseUrl(rawUrl: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'ODOO_BASE_URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'ODOO_BASE_URL is not a valid URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'ODOO_BASE_URL must use https: (or http: for controlled local testing).' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'ODOO_BASE_URL must not embed username or password credentials.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === '169.254.169.254' || hostname === 'metadata.google.internal') {
    return { ok: false, error: 'ODOO_BASE_URL targets a disallowed metadata address.' };
  }

  return { ok: true, normalized: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
}

export function inspectOdooConfig(env: NodeJS.ProcessEnv = process.env): OdooConfigInspection {
  let mode: DataSourceMode = 'synthetic-demo';
  const validationErrors: string[] = [];

  try {
    mode = resolveDataSourceMode(env);
  } catch (err) {
    validationErrors.push(err instanceof Error ? err.message : 'Invalid AMU_DATA_SOURCE_MODE.');
  }

  const rawBaseUrl = (env.ODOO_BASE_URL || '').trim();
  const rawDb = (env.ODOO_DB || '').trim();
  const rawUsername = (env.ODOO_USERNAME || '').trim();
  const rawApiKey = (env.ODOO_API_KEY || '').trim();
  const rawPassword = (env.ODOO_PASSWORD || '').trim();
  const rawAuthMethod = (env.ODOO_AUTH_METHOD || '').trim().toLowerCase();

  let authMethod: OdooAuthMethod | 'none' = 'none';
  if (rawAuthMethod === 'jsonrpc-password') {
    authMethod = 'jsonrpc-password';
  } else if (rawAuthMethod === 'jsonrpc-apikey' || rawAuthMethod === '') {
    authMethod = rawApiKey ? 'jsonrpc-apikey' : rawPassword ? 'jsonrpc-password' : 'none';
  } else {
    validationErrors.push(
      `Unsupported ODOO_AUTH_METHOD '${rawAuthMethod}'. Supported methods: jsonrpc-apikey, jsonrpc-password.`,
    );
  }

  const missingEnvVars: string[] = [];
  if (!rawBaseUrl) missingEnvVars.push('ODOO_BASE_URL');
  if (!rawDb) missingEnvVars.push('ODOO_DB');
  if (!rawUsername) missingEnvVars.push('ODOO_USERNAME');

  if (authMethod === 'jsonrpc-password') {
    if (!rawPassword && !rawApiKey) missingEnvVars.push('ODOO_PASSWORD');
  } else if (!rawApiKey && !rawPassword) {
    missingEnvVars.push('ODOO_API_KEY');
  }

  if (rawBaseUrl) {
    const urlCheck = validateOdooBaseUrl(rawBaseUrl);
    if (!urlCheck.ok) {
      validationErrors.push(urlCheck.error);
    }
  }

  const timeoutMs = clampInt(env.ODOO_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxRetries = clampInt(env.ODOO_MAX_RETRIES, DEFAULT_MAX_RETRIES, 0, MAX_ALLOWED_RETRIES);

  const customModels: OdooCustomModelOverrides = {
    assetModel: (env.ODOO_MODEL_ASSET || '').trim() || null,
    serviceModel: (env.ODOO_MODEL_SERVICE || '').trim() || null,
    replenishmentModel: (env.ODOO_MODEL_REPLENISHMENT || '').trim() || null,
  };

  const configPresent = missingEnvVars.length === 0 && validationErrors.length === 0;

  return {
    mode,
    configPresent,
    missingEnvVars,
    validationErrors,
    authMethod,
    timeoutMs,
    maxRetries,
    customModels,
  };
}

export function loadValidatedOdooConfig(env: NodeJS.ProcessEnv = process.env): OdooRuntimeConfig {
  const inspection = inspectOdooConfig(env);
  if (inspection.validationErrors.length > 0) {
    throw new OdooConfigError(inspection.validationErrors.join(' '));
  }
  if (!inspection.configPresent) {
    throw new OdooConfigError(
      `Odoo 18 configuration incomplete. Missing required server environment variable(s): ${inspection.missingEnvVars.join(', ')}.`,
    );
  }

  const urlCheck = validateOdooBaseUrl(env.ODOO_BASE_URL || '');
  if (!urlCheck.ok) {
    throw new OdooConfigError(urlCheck.error);
  }

  const authMethod: OdooAuthMethod =
    inspection.authMethod === 'jsonrpc-password' ? 'jsonrpc-password' : 'jsonrpc-apikey';
  const secret =
    authMethod === 'jsonrpc-password'
      ? (env.ODOO_PASSWORD || env.ODOO_API_KEY || '').trim()
      : (env.ODOO_API_KEY || env.ODOO_PASSWORD || '').trim();

  if (!secret) {
    throw new OdooConfigError('Odoo 18 server credential is missing.');
  }

  return {
    mode: inspection.mode,
    baseUrl: urlCheck.normalized,
    db: (env.ODOO_DB || '').trim(),
    username: (env.ODOO_USERNAME || '').trim(),
    secret,
    authMethod,
    timeoutMs: inspection.timeoutMs,
    maxRetries: inspection.maxRetries,
    customModels: inspection.customModels,
  };
}

export function sanitizeOdooErrorText(
  rawMessage: string,
  config?: Partial<Pick<OdooRuntimeConfig, 'secret' | 'baseUrl' | 'username' | 'db'>>,
): string {
  let clean = rawMessage || 'Odoo connection error';
  for (const sensitive of [config?.secret, config?.baseUrl, config?.username]) {
    if (sensitive && sensitive.length >= 3) {
      clean = clean.split(sensitive).join('[REDACTED]');
    }
  }
  clean = clean.replace(/https?:\/\/[^\s"'<>]+/gi, '[REDACTED_URL]');
  clean = clean.replace(/(session_id|api[_-]?key|password|token)=([^\s&;]+)/gi, '$1=[REDACTED]');
  return clean.slice(0, 320);
}
