import http from 'node:http';
import https from 'node:https';
import type { LookupAddress } from 'node:dns';
import {
  OdooConfigError,
  sanitizeOdooErrorText,
  validateResolvedOdooDestination,
  type DnsLookupFn,
  type OdooAuthMethod,
  type OdooRuntimeConfig,
  type ValidatedOdooDestination,
} from './odooConfig.ts';

export type OdooErrorCode =
  | 'CONFIG_MISSING'
  | 'AUTH_FAILED'
  | 'ACCESS_DENIED'
  | 'MODEL_NOT_FOUND'
  | 'FIELD_NOT_FOUND'
  | 'INVALID_QUERY'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'UNAVAILABLE'
  | 'RPC_ERROR'
  | 'WRITE_FORBIDDEN';

export class OdooConnectionError extends Error {
  readonly code: OdooErrorCode;
  readonly retryable: boolean;
  readonly statusCode: number;

  constructor(
    code: OdooErrorCode,
    message: string,
    retryable: boolean,
    statusCode = 503,
  ) {
    super(message);
    this.name = 'OdooConnectionError';
    this.code = code;
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

export const READ_ONLY_ORM_METHODS = new Set([
  'search_read',
  'read',
  'search_count',
  'fields_get',
]);

export interface OdooHealthCheckResult {
  ok: boolean;
  latencyMs: number | null;
  authenticated: boolean;
  serverVersion: string | null;
  authMethod: OdooAuthMethod;
  errorCode: OdooErrorCode | null;
  errorSummary: string | null;
  checkedAt: string;
}

export interface OdooFieldMetadata {
  type?: string;
  string?: string;
  required?: boolean;
  relation?: string;
}

export interface OdooReadOnlyClient {
  checkHealth(): Promise<OdooHealthCheckResult>;
  searchRead<T extends Record<string, unknown>>(
    model: string,
    domain: unknown[],
    fields: string[],
    options?: { limit?: number; offset?: number; order?: string },
  ): Promise<T[]>;
  searchCount?(model: string, domain: unknown[]): Promise<number>;
  read?<T extends Record<string, unknown>>(
    model: string,
    ids: number[],
    fields: string[],
  ): Promise<T[]>;
  fieldsGet(model: string, attributes?: string[]): Promise<Record<string, OdooFieldMetadata>>;
}

interface JsonRpcResponse<T> {
  jsonrpc?: string;
  id?: number | string | null;
  result?: T;
  error?: {
    code?: number;
    message?: string;
    data?: {
      name?: string;
      message?: string;
    };
  };
}

const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);

export function classifyOdooJsonRpcError(
  errorObj: NonNullable<JsonRpcResponse<unknown>['error']>,
  config?: Partial<Pick<OdooRuntimeConfig, 'secret' | 'baseUrl' | 'username' | 'db'>>,
): OdooConnectionError {
  const odooErrName = (errorObj.data?.name || '').toLowerCase();
  const rawMsg = errorObj.data?.message || errorObj.message || 'Odoo JSON-RPC error';
  const cleanMsg = sanitizeOdooErrorText(rawMsg, config);

  if (
    odooErrName.includes('accessdenied') ||
    /\baccess denied\b|invalid login|authentication failed|wrong login|bad username/i.test(rawMsg)
  ) {
    return new OdooConnectionError(
      'AUTH_FAILED',
      'Odoo 18 rejected service account credentials.',
      false,
      502,
    );
  }

  if (
    odooErrName.includes('accesserror') ||
    /you are not allowed to|not allowed to access|permission denied|read access.*denied/i.test(rawMsg)
  ) {
    return new OdooConnectionError('ACCESS_DENIED', cleanMsg, false, 502);
  }

  if (
    /model .* does not exist|unknown model|object .* doesn't exist|object .* does not exist/i.test(rawMsg) ||
    (odooErrName.includes('keyerror') && !/field/i.test(rawMsg))
  ) {
    return new OdooConnectionError('MODEL_NOT_FOUND', cleanMsg, false, 502);
  }

  if (/invalid field|unknown field|field .* does not exist/i.test(rawMsg)) {
    return new OdooConnectionError('FIELD_NOT_FOUND', cleanMsg, false, 502);
  }

  if (/invalid domain|invalid leaf|invalid order|cannot parse.*domain/i.test(rawMsg)) {
    return new OdooConnectionError('INVALID_QUERY', cleanMsg, false, 502);
  }

  return new OdooConnectionError('RPC_ERROR', cleanMsg, false, 502);
}

export interface OdooJsonRpcClientOptions {
  verifyDns?: boolean;
  dnsLookup?: DnsLookupFn;
  env?: NodeJS.ProcessEnv;
}

export function createPinnedFetch(validatedDest: ValidatedOdooDestination): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const isHttps = url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object' && !Array.isArray(init.headers)) {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k] = v;
      }
    }
    if (bodyText) {
      headers['Content-Length'] = String(Buffer.byteLength(bodyText, 'utf8'));
    }

    const pinnedLookup = (
      _hostname: string,
      opts: unknown,
      cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      const wantsAll = typeof opts === 'object' && opts !== null && (opts as { all?: boolean }).all === true;
      if (wantsAll) {
        cb(null, [{ address: validatedDest.address, family: validatedDest.family }]);
      } else {
        cb(null, validatedDest.address, validatedDest.family);
      }
    };

    return new Promise<Response>((resolve, reject) => {
      const req = transport.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port,
          path: url.pathname + url.search,
          method: init?.method || 'POST',
          headers,
          lookup: pinnedLookup as unknown as http.RequestOptions['lookup'],
          ...(isHttps ? { servername: url.hostname, rejectUnauthorized: true } : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode ?? 502;
            const resHeaders = new Headers();
            for (const [hk, hv] of Object.entries(res.headers)) {
              if (typeof hv === 'string') resHeaders.set(hk, hv);
              else if (Array.isArray(hv)) resHeaders.set(hk, hv.join(', '));
            }
            resolve(new Response(raw, { status, headers: resHeaders }));
          });
          res.on('error', reject);
        },
      );

      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          req.destroy(abortErr);
          reject(abortErr);
          return;
        }
        const onAbort = () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          req.destroy(abortErr);
          reject(abortErr);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        req.on('close', () => signal.removeEventListener('abort', onAbort));
      }

      req.on('error', reject);
      if (bodyText) {
        req.write(bodyText, 'utf8');
      }
      req.end();
    });
  }) as typeof fetch;
}

export class OdooJsonRpcClient implements OdooReadOnlyClient {
  private readonly config: OdooRuntimeConfig;
  private readonly fetchFn: typeof fetch;
  private readonly usePinnedTransport: boolean;
  private readonly verifyDns: boolean;
  private readonly dnsLookup?: DnsLookupFn;
  private readonly env: NodeJS.ProcessEnv;
  private cachedUid: number | null = null;
  private rpcIdSeq = 1;

  constructor(
    config: OdooRuntimeConfig,
    fetchFn: typeof fetch = fetch,
    options: OdooJsonRpcClientOptions = {},
  ) {
    this.config = config;
    this.fetchFn = fetchFn;
    this.usePinnedTransport = fetchFn === fetch;
    this.verifyDns = options.verifyDns ?? fetchFn === fetch;
    this.dnsLookup = options.dnsLookup;
    this.env = options.env ?? process.env;
  }

  private async verifyDestinationAndResolveFetch(): Promise<typeof fetch> {
    if (!this.verifyDns) return this.fetchFn;
    try {
      const validatedDest = await validateResolvedOdooDestination(
        this.config.baseUrl,
        this.env,
        this.dnsLookup,
      );
      return this.usePinnedTransport ? createPinnedFetch(validatedDest) : this.fetchFn;
    } catch (err) {
      if (err instanceof OdooConfigError) {
        throw err;
      }
      throw new OdooConnectionError(
        'NETWORK_ERROR',
        `Odoo 18 DNS lookup failed: ${sanitizeOdooErrorText(err instanceof Error ? err.message : String(err), this.config)}`,
        false,
        503,
      );
    }
  }

  private async postJsonRpc<T>(
    service: 'common' | 'object',
    method: string,
    args: unknown[],
  ): Promise<T> {
    const activeFetch = await this.verifyDestinationAndResolveFetch();

    const endpoint = `${this.config.baseUrl}/jsonrpc`;
    let lastError: OdooConnectionError | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const response = await activeFetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'call',
            params: {
              service,
              method,
              args,
            },
            id: this.rpcIdSeq++,
          }),
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (response.status === 401 || response.status === 403) {
          throw new OdooConnectionError(
            'AUTH_FAILED',
            'Odoo 18 authentication failed or service account lacks access.',
            false,
            502,
          );
        }

        if (RETRYABLE_HTTP_STATUSES.has(response.status)) {
          lastError = new OdooConnectionError(
            'UNAVAILABLE',
            `Odoo 18 temporarily unavailable (HTTP ${response.status}).`,
            true,
            503,
          );
          if (attempt < this.config.maxRetries) continue;
          throw lastError;
        }

        if (!response.ok) {
          throw new OdooConnectionError(
            'UNAVAILABLE',
            `Odoo 18 HTTP error (${response.status}).`,
            false,
            502,
          );
        }

        const payload = (await response.json()) as JsonRpcResponse<T>;
        if (payload.error) {
          const classified = classifyOdooJsonRpcError(payload.error, this.config);
          if (classified.code === 'AUTH_FAILED') {
            this.cachedUid = null;
          }
          throw classified;
        }

        return payload.result as T;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof OdooConfigError) {
          throw err;
        }
        if (err instanceof OdooConnectionError) {
          if (err.retryable && attempt < this.config.maxRetries) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const isTimeout =
          (err instanceof Error && err.name === 'AbortError') ||
          (typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError');
        const wrapped = new OdooConnectionError(
          isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
          isTimeout
            ? `Odoo 18 request timed out after ${this.config.timeoutMs}ms.`
            : `Odoo 18 network error: ${sanitizeOdooErrorText(err instanceof Error ? err.message : String(err), this.config)}`,
          true,
          503,
        );
        lastError = wrapped;
        if (attempt < this.config.maxRetries) continue;
        throw wrapped;
      }
    }

    throw (
      lastError ??
      new OdooConnectionError('UNAVAILABLE', 'Odoo 18 connection failed.', false, 503)
    );
  }

  private async authenticate(forceRefresh = false): Promise<number> {
    if (this.cachedUid !== null && !forceRefresh) {
      return this.cachedUid;
    }

    const uid = await this.postJsonRpc<number | false | null>('common', 'authenticate', [
      this.config.db,
      this.config.username,
      this.config.secret,
      {},
    ]);

    if (typeof uid !== 'number' || !Number.isInteger(uid) || uid <= 0) {
      this.cachedUid = null;
      throw new OdooConnectionError(
        'AUTH_FAILED',
        'Odoo 18 authentication returned no valid user session.',
        false,
        502,
      );
    }

    this.cachedUid = uid;
    return uid;
  }

  private async executeReadOnlyKw<T>(
    model: string,
    ormMethod: string,
    args: unknown[],
    kwargs: Record<string, unknown> = {},
  ): Promise<T> {
    if (!READ_ONLY_ORM_METHODS.has(ormMethod)) {
      throw new OdooConnectionError(
        'WRITE_FORBIDDEN',
        `Odoo write/mutation method '${ormMethod}' on '${model}' is forbidden in read-only mode.`,
        false,
        403,
      );
    }

    const uid = await this.authenticate();
    return this.postJsonRpc<T>('object', 'execute_kw', [
      this.config.db,
      uid,
      this.config.secret,
      model,
      ormMethod,
      args,
      kwargs,
    ]);
  }

  async checkHealth(): Promise<OdooHealthCheckResult> {
    const startMs = Date.now();
    const checkedAt = new Date().toISOString();
    try {
      const versionInfo = await this.postJsonRpc<{ server_version?: string }>(
        'common',
        'version',
        [],
      );
      await this.authenticate(true);
      return {
        ok: true,
        latencyMs: Date.now() - startMs,
        authenticated: true,
        serverVersion: typeof versionInfo?.server_version === 'string' ? versionInfo.server_version : null,
        authMethod: this.config.authMethod,
        errorCode: null,
        errorSummary: null,
        checkedAt,
      };
    } catch (err) {
      const odooErr =
        err instanceof OdooConnectionError
          ? err
          : new OdooConnectionError(
              err instanceof OdooConfigError ? 'CONFIG_MISSING' : 'UNAVAILABLE',
              sanitizeOdooErrorText(err instanceof Error ? err.message : String(err), this.config),
              false,
            );
      return {
        ok: false,
        latencyMs: Date.now() - startMs,
        authenticated: false,
        serverVersion: null,
        authMethod: this.config.authMethod,
        errorCode: odooErr.code,
        errorSummary: odooErr.message,
        checkedAt,
      };
    }
  }

  async searchRead<T extends Record<string, unknown>>(
    model: string,
    domain: unknown[],
    fields: string[],
    options: { limit?: number; offset?: number; order?: string } = {},
  ): Promise<T[]> {
    const kwargs: Record<string, unknown> = {
      fields,
      limit: Math.max(1, Math.min(500, options.limit ?? 200)),
    };
    if (typeof options.offset === 'number' && options.offset >= 0) {
      kwargs.offset = options.offset;
    }
    if (typeof options.order === 'string' && options.order.trim()) {
      kwargs.order = options.order.trim();
    }

    const rows = await this.executeReadOnlyKw<unknown>('' + model, 'search_read', [domain], kwargs);
    return Array.isArray(rows) ? (rows as T[]) : [];
  }

  async searchCount(model: string, domain: unknown[]): Promise<number> {
    const count = await this.executeReadOnlyKw<unknown>(model, 'search_count', [domain], {});
    return typeof count === 'number' && Number.isFinite(count) ? count : 0;
  }

  async read<T extends Record<string, unknown>>(
    model: string,
    ids: number[],
    fields: string[],
  ): Promise<T[]> {
    if (ids.length === 0) return [];
    const rows = await this.executeReadOnlyKw<unknown>(model, 'read', [ids], { fields });
    return Array.isArray(rows) ? (rows as T[]) : [];
  }

  async fieldsGet(
    model: string,
    attributes: string[] = ['string', 'type', 'required', 'relation'],
  ): Promise<Record<string, OdooFieldMetadata>> {
    const result = await this.executeReadOnlyKw<unknown>(model, 'fields_get', [], { attributes });
    if (typeof result === 'object' && result !== null && !Array.isArray(result)) {
      return result as Record<string, OdooFieldMetadata>;
    }
    return {};
  }
}
