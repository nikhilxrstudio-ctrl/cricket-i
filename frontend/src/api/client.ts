const apiGetCache = new Map<string, { data: unknown; fetchedAt: number }>();
const inFlightGets = new Map<string, Promise<unknown>>();

const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') || window.location.origin;

export interface AuthSession {
  token: string;
  email: string;
  expiresAt: string;
}

const AUTH_STORAGE_KEY = 'ci_auth_session';

export function getAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.token || !parsed?.expiresAt) return null;
    if (Date.now() >= new Date(parsed.expiresAt).getTime()) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setAuthSession(session: AuthSession) {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}

export function clearAuthSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  apiGetCache.clear();
}

function getAuthHeaders(): Record<string, string> {
  const session = getAuthSession();
  return session ? { Authorization: `Bearer ${session.token}` } : {};
}

function buildApiUrl(path: string, params?: Record<string, string | number | undefined>): string {
  const url = new URL(`/api${path}`, API_ORIGIN);
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') {
        url.searchParams.set(k, String(v));
      }
    });
  }
  return url.toString();
}

export function getCachedApi<T>(
  path: string,
  params?: Record<string, string | number | undefined>,
  maxAgeMs = 120_000,
): T | null {
  const key = buildApiUrl(path, params);
  const entry = apiGetCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > maxAgeMs) return null;
  return entry.data as T;
}

export function getCachedApiTimestamp(path: string, params?: Record<string, string | number | undefined>): number | null {
  const key = buildApiUrl(path, params);
  return apiGetCache.get(key)?.fetchedAt ?? null;
}

export async function apiGet<T>(
  path: string,
  params?: Record<string, string | number | undefined>,
  options?: { timeoutMs?: number; forceRefresh?: boolean },
): Promise<T> {
  const key = buildApiUrl(path, params);

  // Deduplicate concurrent identical GET requests (even on forceRefresh)
  if (inFlightGets.has(key)) {
    return inFlightGets.get(key) as Promise<T>;
  }

  const controller = new AbortController();
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const reqPromise = fetch(key, { signal: controller.signal, headers: getAuthHeaders() })
    .then(async (res) => {
      if (res.status === 401 && !path.startsWith('/auth/login')) {
        clearAuthSession();
        window.dispatchEvent(new Event('ci:session-expired'));
      }
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`API ${res.status}: ${text || res.statusText}`);
      }
      const data = (await res.json()) as T;
      apiGetCache.set(key, { data, fetchedAt: Date.now() });
      return data;
    })
    .catch((err) => {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(`Request timeout after ${Math.round(timeoutMs / 1000)}s for ${path}`);
      }
      throw err;
    })
    .finally(() => {
      window.clearTimeout(timer);
      inFlightGets.delete(key);
    });

  inFlightGets.set(key, reqPromise);
  return reqPromise;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const url = new URL(`/api${path}`, API_ORIGIN);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    clearAuthSession();
    window.dispatchEvent(new Event('ci:session-expired'));
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}
