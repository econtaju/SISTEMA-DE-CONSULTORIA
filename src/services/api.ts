/**
 * Frontend API client.
 * Stores the session token strictly in JS memory (never in localStorage or sessionStorage).
 */

let memoryToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

interface CachedGetEntry {
  data: unknown;
  ts: number;
}

const GET_CACHE_TTL_MS = 20_000;
const getCache = new Map<string, CachedGetEntry>();
const inflightGets = new Map<string, Promise<unknown>>();
let mutationEpoch = 0;

function clearAllApiCache(): void {
  mutationEpoch += 1;
  getCache.clear();
  inflightGets.clear();
}

function deleteCompanyCacheKeys(
  map: Map<string, unknown>,
  companyIds: Set<string>
): void {
  for (const key of map.keys()) {
    const matchesCompany = Array.from(companyIds).some((cid) => {
      const companyPrefix = `/api/companies/${cid}`;
      return (
        key === companyPrefix ||
        key.startsWith(`${companyPrefix}/`) ||
        key.startsWith(`${companyPrefix}?`)
      );
    });
    if (
      matchesCompany ||
      key === '/api/companies' ||
      key.startsWith('/api/companies?') ||
      key.startsWith('/api/portfolio/') ||
      key.startsWith('/api/search')
    ) {
      map.delete(key);
    }
  }
}

function isCacheableGet(url: string, method: string): boolean {
  if (method !== 'GET') return false;
  if (
    url.startsWith('/api/health') ||
    url.startsWith('/api/auth/') ||
    url.startsWith('/api/admin/') ||
    url.startsWith('/api/integrations') ||
    url.startsWith('/api/v1/') ||
    url.startsWith('/api/mcp')
  ) {
    return false;
  }
  return true;
}

export function invalidateApiCacheForMutation(url: string, body?: BodyInit | null): void {
  mutationEpoch += 1;
  const companyMatch = url.match(/^\/api\/companies\/(\d+)/);
  if (companyMatch) {
    const companyIds = new Set<string>([companyMatch[1]]);
    let cloneTargetMissing = false;

    if (typeof body === 'string' && body.trim()) {
      try {
        const parsed = JSON.parse(body) as { targetCompanyId?: unknown };
        const rawTarget = Number(parsed?.targetCompanyId);
        if (Number.isInteger(rawTarget) && rawTarget > 0) {
          companyIds.add(String(rawTarget));
        }
      } catch {
        if (url.includes('/clone')) {
          cloneTargetMissing = true;
        }
      }
    } else if (url.includes('/clone')) {
      cloneTargetMissing = true;
    }

    if (cloneTargetMissing) {
      getCache.clear();
      inflightGets.clear();
      return;
    }

    deleteCompanyCacheKeys(getCache, companyIds);
    deleteCompanyCacheKeys(inflightGets, companyIds);
    return;
  }
  getCache.clear();
  inflightGets.clear();
}

export function setAuthToken(token: string | null): void {
  if (!token || memoryToken !== token) {
    clearAllApiCache();
  }
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setOnUnauthorized(cb: () => void): void {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();

  if (isCacheableGet(url, method)) {
    const cached = getCache.get(url);
    if (cached && Date.now() - cached.ts < GET_CACHE_TTL_MS) {
      return cached.data as T;
    }
    const existingInflight = inflightGets.get(url);
    if (existingInflight) {
      return existingInflight as Promise<T>;
    }
  } else if (method !== 'GET') {
    invalidateApiCacheForMutation(url, options.body);
  }

  const startedEpoch = mutationEpoch;

  const exec = (async (): Promise<T> => {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (memoryToken) {
      headers.set('Authorization', `Bearer ${memoryToken}`);
    }

    const res = await fetch(url, { ...options, headers });

    if (res.status === 401 && !url.startsWith('/api/auth/login') && !url.startsWith('/api/auth/recover')) {
      memoryToken = null;
      clearAllApiCache();
      if (onUnauthorizedCallback) onUnauthorizedCallback();
    }

    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : null;

    if (!res.ok) {
      throw new ApiError(
        res.status,
        (data && typeof data.error === 'string' ? data.error : null) ||
          `Erro de comunicação (${res.status}).`
      );
    }

    if (method !== 'GET') {
      invalidateApiCacheForMutation(url, options.body);
    } else if (isCacheableGet(url, method) && startedEpoch === mutationEpoch) {
      getCache.set(url, { data, ts: Date.now() });
    }
    return data as T;
  })();

  if (isCacheableGet(url, method)) {
    inflightGets.set(url, exec);
    try {
      return await exec;
    } finally {
      if (inflightGets.get(url) === exec) {
        inflightGets.delete(url);
      }
    }
  }

  return exec;
}

/**
 * Downloads a binary file from a protected endpoint using the in-memory Bearer token
 * (never leaking tokens in URL query parameters).
 */
export async function apiDownloadBlob(
  url: string,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const headers = new Headers();
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(url, { method: 'GET', headers });

  if (res.status === 401) {
    memoryToken = null;
    clearAllApiCache();
    if (onUnauthorizedCallback) onUnauthorizedCallback();
  }

  if (!res.ok) {
    const contentType = res.headers.get('content-type') || '';
    const errBody = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
    throw new ApiError(
      res.status,
      (errBody && typeof errBody.error === 'string' ? errBody.error : null) ||
        `Erro ao baixar arquivo (${res.status}).`
    );
  }

  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || fallbackFilename;
  const blob = await res.blob();
  return { blob, filename };
}

