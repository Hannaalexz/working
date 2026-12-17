import { lookup } from 'node:dns/promises';
import net from 'node:net';
import type { DataSourceMode } from '../types/enterprise.ts';

export type OdooAuthMethod = 'jsonrpc-apikey' | 'jsonrpc-password';

export interface OdooCustomModelOverrides {
  assetModel: string | null;
  serviceModel: string | null;
  replenishmentModel: string | null;
  knowledgeModel: string | null;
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
  pageSize: number;
  maxRecordsPerModel: number;
  allowInsecureHttp: boolean;
  allowedHosts: string[];
  customModels: OdooCustomModelOverrides;
}

export interface OdooConfigInspection {
  mode: DataSourceMode;
  configPresent: boolean;
  missingEnvVars: string[];
  validationErrors: string[];
  warnings: string[];
  authMethod: OdooAuthMethod | 'none';
  timeoutMs: number;
  maxRetries: number;
  pageSize: number;
  maxRecordsPerModel: number;
  allowInsecureHttp: boolean;
  allowedHosts: string[];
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
const DEFAULT_PAGE_SIZE = 200;
const MIN_PAGE_SIZE = 1;
const MAX_PAGE_SIZE = 500;
const DEFAULT_MAX_RECORDS_PER_MODEL = 2000;
const MIN_RECORDS_PER_MODEL = 1;
const MAX_RECORDS_PER_MODEL = 10000;

const DISALLOWED_HOSTNAMES = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '100.100.100.200',
]);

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

function parseBooleanFlag(raw: string | undefined): boolean {
  return (raw || '').trim().toLowerCase() === 'true';
}

function parseAllowedHosts(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    ),
  );
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function normalizeMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice('::ffff:'.length);
    if (net.isIPv4(tail)) return tail;
    const parts = tail.split(':');
    if (parts.length === 2) {
      const hi = Number.parseInt(parts[0], 16);
      const lo = Number.parseInt(parts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      }
    }
  }
  return null;
}

export function classifyDisallowedIpAddress(
  rawIp: string,
  options: { isProduction: boolean; allowLocalhostInDev?: boolean },
): string | null {
  const ip = stripIpv6Brackets(rawIp.trim().toLowerCase());
  const ipVersion = net.isIP(ip);
  if (ipVersion === 0) return null;

  const mappedV4 = ipVersion === 6 ? normalizeMappedIpv4(ip) : null;
  if (mappedV4) {
    return classifyDisallowedIpAddress(mappedV4, options);
  }

  if (ipVersion === 4) {
    const octets = ip.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = octets;
    if (a === 0) {
      return 'ODOO_BASE_URL targets an unspecified IPv4 address (0.0.0.0/8).';
    }
    if (a === 169 && b === 254) {
      return 'ODOO_BASE_URL targets a link-local / cloud metadata IPv4 address (169.254.0.0/16).';
    }
    if (ip === '100.100.100.200') {
      return 'ODOO_BASE_URL targets a disallowed cloud metadata IP address.';
    }
    if (a >= 224) {
      return 'ODOO_BASE_URL targets a multicast/reserved IPv4 address.';
    }
    if (a === 127 && (options.isProduction || !options.allowLocalhostInDev)) {
      return 'ODOO_BASE_URL targets a loopback IPv4 address (127.0.0.0/8), which is disallowed in production.';
    }
    return null;
  }

  // IPv6 checks
  const normalized = ip.split('%')[0];
  if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') {
    return 'ODOO_BASE_URL targets an unspecified IPv6 address (::).';
  }
  if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') {
    if (options.isProduction || !options.allowLocalhostInDev) {
      return 'ODOO_BASE_URL targets an IPv6 loopback address (::1), which is disallowed in production.';
    }
    return null;
  }
  if (/^fe[89ab][0-9a-f]:/i.test(normalized) || normalized.startsWith('fe80:')) {
    return 'ODOO_BASE_URL targets an IPv6 link-local address (fe80::/10).';
  }
  if (normalized.startsWith('ff')) {
    return 'ODOO_BASE_URL targets an IPv6 multicast address (ff00::/8).';
  }
  return null;
}

function isHostAllowlisted(hostname: string, allowedHosts: string[]): boolean {
  if (allowedHosts.length === 0) return true;
  const clean = stripIpv6Brackets(hostname.toLowerCase());
  return allowedHosts.some((entry) => {
    const cleanEntry = stripIpv6Brackets(entry);
    if (cleanEntry.startsWith('*.')) {
      const suffix = cleanEntry.slice(1);
      return clean.endsWith(suffix) && clean.length > suffix.length;
    }
    return clean === cleanEntry;
  });
}

function validateOdooBaseUrl(
  rawUrl: string,
  env: NodeJS.ProcessEnv,
): { ok: true; normalized: string; warnings: string[] } | { ok: false; error: string } {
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

  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const allowInsecureHttp = parseBooleanFlag(env.ODOO_ALLOW_INSECURE_HTTP);
  const allowedHosts = parseAllowedHosts(env.ODOO_ALLOWED_HOSTS);
  const warnings: string[] = [];

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'ODOO_BASE_URL must not embed username or password credentials.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'ODOO_BASE_URL must use https: (or explicitly configured internal staging http:).' };
  }

  const hostname = stripIpv6Brackets(parsed.hostname.toLowerCase());
  if (
    DISALLOWED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.internal') && hostname.includes('metadata')
  ) {
    return { ok: false, error: 'ODOO_BASE_URL targets a disallowed metadata address.' };
  }

  if ((hostname === 'localhost' || hostname.endsWith('.localhost')) && isProd) {
    return { ok: false, error: 'ODOO_BASE_URL cannot target localhost in production.' };
  }

  const ipBlockReason = classifyDisallowedIpAddress(hostname, {
    isProduction: isProd,
    allowLocalhostInDev: !isProd,
  });
  if (ipBlockReason) {
    return { ok: false, error: ipBlockReason };
  }

  if (allowedHosts.length > 0 && !isHostAllowlisted(hostname, allowedHosts)) {
    return {
      ok: false,
      error: `ODOO_BASE_URL host '${hostname}' is not in ODOO_ALLOWED_HOSTS.`,
    };
  }

  if (parsed.protocol === 'http:') {
    if (isProd) {
      if (!allowInsecureHttp) {
        return {
          ok: false,
          error:
            'ODOO_BASE_URL must use https: in production. For an isolated private-network staging exception, set ODOO_ALLOW_INSECURE_HTTP=true and ODOO_ALLOWED_HOSTS.',
        };
      }
      if (allowedHosts.length === 0) {
        return {
          ok: false,
          error:
            'ODOO_ALLOW_INSECURE_HTTP=true in production requires an explicit ODOO_ALLOWED_HOSTS allowlist.',
        };
      }
      warnings.push(
        `Insecure HTTP transport explicitly enabled for allowlisted staging host '${hostname}'. Use HTTPS before production cutover.`,
      );
    } else {
      warnings.push(
        `ODOO_BASE_URL uses plaintext http:// (${hostname}). Ensure this is a controlled local/internal staging network.`,
      );
    }
  }

  return {
    ok: true,
    normalized: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
    warnings,
  };
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface ValidatedOdooDestination {
  address: string;
  family: 4 | 6;
}

export async function validateResolvedOdooDestination(
  baseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  lookupFn: DnsLookupFn = (host) => lookup(host, { all: true }),
): Promise<ValidatedOdooDestination> {
  const parsed = new URL(baseUrl);
  const hostname = stripIpv6Brackets(parsed.hostname.toLowerCase());
  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';

  const ipFamily = net.isIP(hostname);
  if (ipFamily !== 0) {
    const reason = classifyDisallowedIpAddress(hostname, {
      isProduction: isProd,
      allowLocalhostInDev: !isProd,
    });
    if (reason) {
      throw new OdooConfigError(reason);
    }
    return { address: hostname, family: ipFamily as 4 | 6 };
  }

  const resolved = await lookupFn(hostname);
  if (!resolved || resolved.length === 0) {
    throw new Error(`DNS resolution for Odoo host '${hostname}' returned no addresses.`);
  }

  for (const record of resolved) {
    const reason = classifyDisallowedIpAddress(record.address, {
      isProduction: isProd,
      allowLocalhostInDev: !isProd,
    });
    if (reason) {
      throw new OdooConfigError(
        `DNS resolution for Odoo host '${hostname}' returned a disallowed destination IP.`,
      );
    }
  }

  const first = resolved[0];
  const detectedFamily = net.isIP(first.address);
  return {
    address: first.address,
    family: (detectedFamily === 6 ? 6 : 4) as 4 | 6,
  };
}

export function inspectOdooConfig(env: NodeJS.ProcessEnv = process.env): OdooConfigInspection {
  let mode: DataSourceMode = 'synthetic-demo';
  const validationErrors: string[] = [];
  const warnings: string[] = [];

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
    const urlCheck = validateOdooBaseUrl(rawBaseUrl, env);
    if (!urlCheck.ok) {
      validationErrors.push(urlCheck.error);
    } else {
      warnings.push(...urlCheck.warnings);
    }
  }

  const timeoutMs = clampInt(env.ODOO_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
  const maxRetries = clampInt(env.ODOO_MAX_RETRIES, DEFAULT_MAX_RETRIES, 0, MAX_ALLOWED_RETRIES);
  const pageSize = clampInt(env.ODOO_PAGE_SIZE, DEFAULT_PAGE_SIZE, MIN_PAGE_SIZE, MAX_PAGE_SIZE);
  const maxRecordsPerModel = clampInt(
    env.ODOO_MAX_RECORDS_PER_MODEL,
    DEFAULT_MAX_RECORDS_PER_MODEL,
    MIN_RECORDS_PER_MODEL,
    MAX_RECORDS_PER_MODEL,
  );
  const allowInsecureHttp = parseBooleanFlag(env.ODOO_ALLOW_INSECURE_HTTP);
  const allowedHosts = parseAllowedHosts(env.ODOO_ALLOWED_HOSTS);

  const customModels: OdooCustomModelOverrides = {
    assetModel: (env.ODOO_MODEL_ASSET || '').trim() || null,
    serviceModel: (env.ODOO_MODEL_SERVICE || '').trim() || null,
    replenishmentModel: (env.ODOO_MODEL_REPLENISHMENT || '').trim() || null,
    knowledgeModel: (env.ODOO_MODEL_KNOWLEDGE || '').trim() || null,
  };

  const configPresent = missingEnvVars.length === 0 && validationErrors.length === 0;

  return {
    mode,
    configPresent,
    missingEnvVars,
    validationErrors,
    warnings,
    authMethod,
    timeoutMs,
    maxRetries,
    pageSize,
    maxRecordsPerModel,
    allowInsecureHttp,
    allowedHosts,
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

  const urlCheck = validateOdooBaseUrl(env.ODOO_BASE_URL || '', env);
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
    pageSize: inspection.pageSize,
    maxRecordsPerModel: inspection.maxRecordsPerModel,
    allowInsecureHttp: inspection.allowInsecureHttp,
    allowedHosts: inspection.allowedHosts,
    customModels: inspection.customModels,
  };
}

export function extractSanitizationHintsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Partial<Pick<OdooRuntimeConfig, 'secret' | 'baseUrl' | 'username' | 'db'>> {
  return {
    secret: (env.ODOO_API_KEY || env.ODOO_PASSWORD || '').trim() || undefined,
    baseUrl: (env.ODOO_BASE_URL || '').trim() || undefined,
    username: (env.ODOO_USERNAME || '').trim() || undefined,
    db: (env.ODOO_DB || '').trim() || undefined,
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
  clean = clean.replace(/(Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]+/gi, '$1 [REDACTED]');
  clean = clean.replace(/(session_id|api[_-]?key|password|secret|token)=([^\s&;]+)/gi, '$1=[REDACTED]');
  return clean.slice(0, 320);
}
