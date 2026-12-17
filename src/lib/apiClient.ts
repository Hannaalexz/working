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

async function extractErrorMessage(res: Response): Promise<string | undefined> {
  try {
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return undefined;
    }
    const payload = (await res.json()) as { error?: unknown; message?: unknown };
    if (typeof payload?.error === 'string' && payload.error.trim()) {
      return payload.error.trim();
    }
    if (typeof payload?.message === 'string' && payload.message.trim()) {
      return payload.message.trim();
    }
  } catch {
    // Ignore malformed JSON error bodies safely
  }
  return undefined;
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

      return fetchFn(input, { ...init, headers });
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
      const serverMsg = await extractErrorMessage(response);
      const { code, message } = buildErrorMessageForStatus(response.status, serverMsg);
      throw new ApiRequestError(response.status, code, message);
    }
    return (await response.json()) as T;
  }

  return { authFetch, apiRequestJson };
}
