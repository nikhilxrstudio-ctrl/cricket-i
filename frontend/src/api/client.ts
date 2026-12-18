const apiGetCache = new Map<string, unknown>();

const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') || window.location.origin;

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

export function getCachedApi<T>(path: string, params?: Record<string, string | number | undefined>): T | null {
  const key = buildApiUrl(path, params);
  return apiGetCache.has(key) ? (apiGetCache.get(key) as T) : null;
}

export async function apiGet<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const key = buildApiUrl(path, params);
  const res = await fetch(key);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  const data = (await res.json()) as T;
  apiGetCache.set(key, data);
  return data;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const url = new URL(`/api${path}`, API_ORIGIN);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text || res.statusText}`);
  }
  return res.json() as Promise<T>;
}
