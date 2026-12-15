import type { ApiErrorBody } from '@wa/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Auth endpoints whose 401 means "wrong credentials", not "access token expired". */
const NO_REFRESH = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

let refreshing: Promise<boolean> | null = null;

/** One in-flight refresh shared by all concurrent 401s. */
function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Builds a query string, dropping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export async function apiFetch<T>(
  path: string,
  options: { method?: Method; body?: unknown } = {},
  retried = false,
): Promise<T> {
  const { method = 'GET', body } = options;
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet connection.');
  }

  if (res.status === 401 && !retried && !NO_REFRESH.has(path) && (await refreshSession())) {
    return apiFetch<T>(path, options, true);
  }

  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as ApiErrorBody | null;
    const fallback =
      res.status === 413 ? 'The file is too large (max 5 MB).' : 'Something went wrong';
    throw new ApiError(res.status, err?.message ?? fallback, err?.fieldErrors);
  }
  if (res.status === 204 || res.status === 202) {
    return (await res.json().catch(() => undefined)) as T;
  }
  return (await res.json()) as T;
}
