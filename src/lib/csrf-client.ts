/**
 * Client-side per-session CSRF token manager, DB health event propagation, and safe fetch wrapper.
 * Automatically attaches `X-CSRF-Token` on all mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`),
 * propagates Level 2 / Level 3 expiry events back to the UI shell, and signals DB unavailability
 * (`503` / `DB_UNAVAILABLE` / network failure) so writes are visibly refused rather than silently cached.
 */

let cachedCsrfToken: string | null = null;
let inflightSessionPromise: Promise<string> | null = null;
let lastDbError: string | null = null;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function getClientDbError(): string | null {
  return lastDbError;
}

export function reportClientDbError(message: string): void {
  lastDbError = message;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('pr:db-error', { detail: { message } }));
  }
}

export function clearClientDbError(): void {
  if (lastDbError !== null) {
    lastDbError = null;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pr:db-recovered'));
    }
  }
}

export function setClientCsrfToken(token: string | null): void {
  cachedCsrfToken = token && token.trim() ? token.trim() : null;
}

export function clearClientCsrfToken(): void {
  cachedCsrfToken = null;
  inflightSessionPromise = null;
}

export async function ensureClientCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedCsrfToken) {
    return cachedCsrfToken;
  }
  if (!forceRefresh && inflightSessionPromise) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = (async () => {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'fetch' },
      });
      if (res.status === 503) {
        const body = (await res.clone().json().catch(() => ({}))) as { error?: string };
        reportClientDbError(
          body.error || 'Database unavailable or DATABASE_URL missing. Writes are disabled.',
        );
        return '';
      }
      if (!res.ok) {
        return '';
      }
      const data = (await res.json()) as { csrfToken?: unknown; dbConnected?: boolean };
      if (data.dbConnected === false) {
        reportClientDbError('Database unavailable or DATABASE_URL missing. Writes are disabled.');
      } else {
        clearClientDbError();
      }
      const token = typeof data.csrfToken === 'string' ? data.csrfToken.trim() : '';
      if (token) {
        cachedCsrfToken = token;
      }
      return token;
    } catch {
      reportClientDbError('Cannot reach backend server/database. Writes are disabled.');
      return '';
    } finally {
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

function buildHeaders(initHeaders: HeadersInit | undefined, csrfToken: string): Headers {
  const headers = new Headers(initHeaders);
  if (csrfToken && !headers.has('X-CSRF-Token')) {
    headers.set('X-CSRF-Token', csrfToken);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'fetch');
  }
  return headers;
}

function dispatchAccessEvent(code: string | undefined): void {
  if (typeof window === 'undefined' || !code) return;
  if (
    code === 'SENSITIVE_UNLOCK_REQUIRED' ||
    code === 'SENSITIVE_UNLOCK_EXPIRED' ||
    code === 'SENSITIVE_CODE_UNCONFIGURED'
  ) {
    window.dispatchEvent(new CustomEvent('pr:level2-required', { detail: { code } }));
  } else if (code === 'ADMIN_ELEVATION_REQUIRED' || code === 'ADMIN_ELEVATION_EXPIRED') {
    window.dispatchEvent(new CustomEvent('pr:level3-required', { detail: { code } }));
  }
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isMutating = MUTATING_METHODS.has(method);

  let csrfToken = '';
  if (isMutating) {
    csrfToken = await ensureClientCsrfToken(false);
  }

  const doRequest = (token: string) =>
    fetch(input, {
      ...init,
      credentials: init.credentials ?? 'include',
      headers: buildHeaders(init.headers, token),
    });

  let response: Response;
  try {
    response = await doRequest(csrfToken);
  } catch (err) {
    reportClientDbError(
      'Unable to reach server or Neon database. Verify connection before writing data.',
    );
    throw err;
  }

  if (response.status === 503 && typeof response.clone === 'function') {
    const body = (await response.clone().json().catch(() => ({}))) as {
      error?: string;
      code?: string;
    };
    reportClientDbError(
      body.error || 'Database unavailable or DATABASE_URL missing. Writes are disabled.',
    );
  } else if (response.ok) {
    clearClientDbError();
  }

  if (response.status === 403 && typeof response.clone === 'function') {
    try {
      const cloned = (await response.clone().json()) as { code?: string };
      if (isMutating && cloned?.code === 'CSRF_INVALID') {
        const refreshed = await ensureClientCsrfToken(true);
        if (refreshed) {
          response = await doRequest(refreshed);
        }
      } else {
        dispatchAccessEvent(cloned?.code);
      }
    } catch {
      // Ignore non-JSON 403 bodies
    }
  }

  return response;
}
