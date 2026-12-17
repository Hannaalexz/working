export interface AuthTokenProvider {
  waitForReady: () => Promise<void>;
  hasUser: () => boolean;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export function buildErrorMessageForStatus(status: number, serverMessage?: string): {
  code: string;
  message: string;
} {
  const cleanServerMsg = typeof serverMessage === 'string' && serverMessage.trim()
    ? serverMessage.trim()
    : '';

  switch (status) {
    case 400:
      return {
        code: 'BAD_REQUEST',
        message: cleanServerMsg || 'The request was invalid. Please verify your inputs.',
      };
    case 401:
      return {
        code: 'UNAUTHORIZED',
        message:
          cleanServerMsg || 'Your enterprise session has expired or could not be verified. Please sign in again.',
      };
    case 403:
      return {
        code: 'FORBIDDEN',
        message:
          cleanServerMsg || 'Access denied. Your account does not have permission for this resource or branch.',
      };
    case 404:
      return {
        code: 'NOT_FOUND',
        message: cleanServerMsg || 'The requested enterprise resource was not found.',
      };
    case 429:
      return {
        code: 'RATE_LIMITED',
        message: cleanServerMsg || 'Too many requests. Please wait a moment and try again.',
      };
    default:
      if (status >= 500) {
        return {
          code: 'SERVER_ERROR',
          message: cleanServerMsg || 'The server encountered an error while processing your request.',
        };
      }
      return {
        code: 'REQUEST_FAILED',
        message: cleanServerMsg || `Request failed with status ${status}.`,
      };
  }
}

function looksLikeHtml(rawText: string, contentType: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) {
    return true;
  }
  const trimmed = rawText.trimStart();
  return /^<(?:!doctype\b|html\b|\?xml\b|head\b|body\b)/i.test(trimmed);
}

async function parseErrorDetails(res: Response): Promise<{
  isHtml: boolean;
  serverMessage?: string;
}> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  try {
    const rawText = await res.text();
    if (looksLikeHtml(rawText, contentType)) {
      return { isHtml: true };
    }
    if (contentType.includes('application/json') || rawText.trimStart().startsWith('{')) {
      const payload = JSON.parse(rawText) as { error?: unknown; message?: unknown };
      if (typeof payload?.error === 'string' && payload.error.trim()) {
        return { isHtml: false, serverMessage: payload.error.trim() };
      }
      if (typeof payload?.message === 'string' && payload.message.trim()) {
        return { isHtml: false, serverMessage: payload.message.trim() };
      }
    }
  } catch {
    // Ignore malformed error bodies safely without leaking raw payload text
  }
  return { isHtml: false };
}

export function createAuthenticatedApiClient(
  tokenProvider: AuthTokenProvider,
  fetchFn: typeof fetch = fetch,
) {
  async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
    await tokenProvider.waitForReady();
    if (!tokenProvider.hasUser()) {
      throw new ApiRequestError(401, 'UNAUTHENTICATED', 'Authentication required. Please sign in.');
    }

    const sendWithToken = async (forceRefresh: boolean): Promise<Response> => {
      const token = await tokenProvider.getIdToken(forceRefresh);
      if (!token) {
        throw new ApiRequestError(
          401,
          'UNAUTHENTICATED',
          'Unable to obtain a valid session token. Please sign in again.',
        );
      }

      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      try {
        return await fetchFn(input, { ...init, headers });
      } catch (err) {
        if (err instanceof ApiRequestError) {
          throw err;
        }
        throw new ApiRequestError(
          503,
          'BACKEND_UNREACHABLE',
          'Unable to reach the AMU backend server. Ensure the backend is running (npm run dev) and retry.',
        );
      }
    };

    let response = await sendWithToken(false);
    if (response.status === 401) {
      // Attempt one forced Firebase ID token refresh before failing the request
      response = await sendWithToken(true);
    }
    return response;
  }

  async function apiRequestJson<T>(input: string, init: RequestInit = {}): Promise<T> {
    const response = await authFetch(input, init);
    if (!response.ok) {
      const { isHtml, serverMessage } = await parseErrorDetails(response);
      if (isHtml) {
        throw new ApiRequestError(
          response.status,
          'BACKEND_HTML_ERROR',
          'API request returned an HTML page instead of JSON. Ensure the AMU Express server (npm run dev) is running and handling /api routes.',
        );
      }
      const { code, message } = buildErrorMessageForStatus(response.status, serverMessage);
      throw new ApiRequestError(response.status, code, message);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const rawText = await response.text();

    if (looksLikeHtml(rawText, contentType)) {
      throw new ApiRequestError(
        502,
        'INVALID_API_RESPONSE',
        'Backend API returned HTML instead of JSON. Ensure the AMU Express server (npm run dev) is running and /api requests are routed to Express rather than frontend index.html.',
      );
    }

    if (!rawText.trim()) {
      throw new ApiRequestError(
        502,
        'INVALID_JSON_RESPONSE',
        'Backend API returned an empty response when JSON was expected.',
      );
    }

    try {
      return JSON.parse(rawText) as T;
    } catch {
      throw new ApiRequestError(
        502,
        'INVALID_JSON_RESPONSE',
        'Backend API returned malformed non-JSON data.',
      );
    }
  }

  return { authFetch, apiRequestJson };
}
