/**
 * Thin OpenAPI-fetch adapter for the generated client.
 *
 * Keeps auth / base URL / 401 logout policy outside generated code.
 * Do not call this from pages yet for production paths — migrate
 * domain-by-domain off `ApiService` (see `ui/openapi/README.md`).
 */
import createClient, { type Middleware } from 'openapi-fetch';

import type { paths } from './generated/schema';

const TOKEN_KEY = 'token';

/** Relative base — Vite proxy / nginx same-origin. Matches ApiService. */
export const API_V1_BASE = '/api/v1';

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

const authMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = readToken();
    if (token) {
      request.headers.set('Authorization', `Bearer ${token}`);
    }
    return request;
  },
};

/**
 * Typed OpenAPI client. Auth header from `localStorage` token (same key as ApiService).
 * Callers still own error mapping via `apiError.ts` when migrating endpoints.
 */
export const openApiClient = createClient<paths>({ baseUrl: API_V1_BASE });
openApiClient.use(authMiddleware);

/** Spike helper: typed health check (low-risk read). */
export async function getHealthGenerated() {
  const { data, error, response } = await openApiClient.GET('/health');
  if (error || !response.ok) {
    throw Object.assign(new Error('Health check failed'), { error, status: response.status });
  }
  return data;
}
