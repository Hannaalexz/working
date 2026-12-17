import {
  sanitizeOdooErrorText,
  type OdooAuthMethod,
  type OdooRuntimeConfig,
} from './odooConfig.ts';

export type OdooErrorCode =
  | 'CONFIG_MISSING'
  | 'AUTH_FAILED'
  | 'TIMEOUT'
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

export class OdooJsonRpcClient implements OdooReadOnlyClient {
  private readonly config: OdooRuntimeConfig;
  private readonly fetchFn: typeof fetch;
  private cachedUid: number | null = null;
  private rpcIdSeq = 1;

  constructor(config: OdooRuntimeConfig, fetchFn: typeof fetch = fetch) {
    this.config = config;
    this.fetchFn = fetchFn;
  }

  private async postJsonRpc<T>(
    service: 'common' | 'object',
    method: string,
    args: unknown[],
  ): Promise<T> {
    const endpoint = `${this.config.baseUrl}/jsonrpc`;
    let lastError: OdooConnectionError | null = null;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const response = await this.fetchFn(endpoint, {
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
          const odooErrName = payload.error.data?.name || '';
          const odooErrMsg = sanitizeOdooErrorText(
            payload.error.data?.message || payload.error.message || 'Odoo JSON-RPC error',
            this.config,
          );
          if (
            odooErrName.includes('AccessDenied') ||
            /access denied|invalid login|authentication/i.test(odooErrMsg)
          ) {
            throw new OdooConnectionError(
              'AUTH_FAILED',
              'Odoo 18 rejected service account credentials.',
              false,
              502,
            );
          }
          throw new OdooConnectionError('RPC_ERROR', odooErrMsg, false, 502);
        }

        return payload.result as T;
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof OdooConnectionError) {
          if (err.retryable && attempt < this.config.maxRetries) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const isTimeout = err instanceof Error && err.name === 'AbortError';
        const wrapped = new OdooConnectionError(
          isTimeout ? 'TIMEOUT' : 'UNAVAILABLE',
          isTimeout
            ? `Odoo 18 request timed out after ${this.config.timeoutMs}ms.`
            : `Odoo 18 connection unavailable: ${sanitizeOdooErrorText(err instanceof Error ? err.message : String(err), this.config)}`,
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
        `Odoo write/mutation method '${ormMethod}' on '${model}' is forbidden in Batch 3A read-only mode.`,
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
              'UNAVAILABLE',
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
