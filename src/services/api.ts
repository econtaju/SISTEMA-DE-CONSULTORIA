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

function isCacheableGet(url: string, method: string): boolean {
  if (method !== 'GET') return false;
  if (
    url.startsWith('/api/health') ||
    url.startsWith('/api/auth/') ||
    url.startsWith('/api/admin/')
  ) {
    return false;
  }
  return true;
}

export function invalidateApiCacheForMutation(url: string): void {
  const companyMatch = url.match(/^\/api\/companies\/(\d+)/);
  if (companyMatch) {
    const companyPrefix = `/api/companies/${companyMatch[1]}`;
    for (const key of getCache.keys()) {
      if (
        key.startsWith(companyPrefix) ||
        key.startsWith('/api/portfolio/') ||
        key.startsWith('/api/search')
      ) {
        getCache.delete(key);
      }
    }
    return;
  }
  getCache.clear();
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  if (!token) {
    getCache.clear();
    inflightGets.clear();
  }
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
    invalidateApiCacheForMutation(url);
  }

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
      getCache.clear();
      inflightGets.clear();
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

    if (isCacheableGet(url, method)) {
      getCache.set(url, { data, ts: Date.now() });
    }
    return data as T;
  })();

  if (isCacheableGet(url, method)) {
    inflightGets.set(url, exec);
    try {
      return await exec;
    } finally {
      inflightGets.delete(url);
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

