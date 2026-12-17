import { ApiRequestError } from '../lib/apiClient.ts';
import type { AuthContext, FilteredWorkspacePayload } from '../types/enterprise.ts';

export type JsonApiRequester = <T>(input: string, init?: RequestInit) => Promise<T>;

export async function fetchServerAuthContextWithClient(
  apiRequestJson: JsonApiRequester,
): Promise<AuthContext> {
  const payload = await apiRequestJson<{ authContext?: AuthContext }>('/api/auth/me', {
    method: 'GET',
  });
  if (!payload?.authContext) {
    throw new ApiRequestError(
      502,
      'INVALID_API_RESPONSE',
      'Server auth response did not include a valid AuthContext.',
    );
  }
  return payload.authContext;
}

export async function loadWorkspacePayloadWithClient(
  apiRequestJson: JsonApiRequester,
  branchId?: string,
): Promise<FilteredWorkspacePayload> {
  const cleanBranch = branchId?.trim();
  const url = cleanBranch
    ? `/api/workspace?branchId=${encodeURIComponent(cleanBranch)}`
    : '/api/workspace';
  return apiRequestJson<FilteredWorkspacePayload>(url, { method: 'GET' });
}
