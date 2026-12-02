/**
 * Frontend API client.
 * Stores the session token strictly in JS memory (never in localStorage or sessionStorage).
 */

let memoryToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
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
  return data as T;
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

