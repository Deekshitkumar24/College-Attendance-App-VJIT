import type { Role } from '@attendpro/shared';

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AuthMeResponse {
  user: {
    id: string;
    institutionalId: string;
    fullName: string;
    emailMasked: string | null;
  };
  activeRole: Role;
  availableRoles: Role[];
  mfaEnabled: boolean;
  mfaSatisfied: boolean;
  redirectTo: string;
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const cookies = document.cookie.split(';');
  for (const part of cookies) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      return decodeURIComponent(trimmed.slice(name.length + 1));
    }
  }
  return null;
}

async function ensureCsrfToken(): Promise<string> {
  const existing = readCookie('attendpro_csrf');
  if (existing) {
    return existing;
  }
  const res = await fetch(`${API_BASE}/api/v1/auth/csrf`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (res.ok) {
    const data = (await res.json()) as { csrfToken?: string };
    if (data.csrfToken) {
      return data.csrfToken;
    }
  }
  return readCookie('attendpro_csrf') || '';
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH';
    body?: unknown;
  } = {},
): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(0, 'OFFLINE', 'You appear to be offline. Reconnect and retry.');
  }

  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {};

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (method !== 'GET') {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  const res = await fetch(`${API_BASE}/api/v1${path}`, {
    method,
    credentials: 'include',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    cache: 'no-store',
  });

  if (!res.ok) {
    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      // ignore non-json body
    }
    throw new ApiError(
      res.status,
      typeof payload['code'] === 'string' ? payload['code'] : 'REQUEST_FAILED',
      typeof payload['message'] === 'string'
        ? payload['message']
        : `Request failed with status ${res.status}.`,
      typeof payload['details'] === 'object' && payload['details'] !== null
        ? (payload['details'] as Record<string, unknown>)
        : undefined,
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as T;
}

export async function apiUploadForm<T>(path: string, formData: FormData): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError(0, 'OFFLINE', 'You appear to be offline. Reconnect and retry.');
  }

  const headers: Record<string, string> = {};
  const csrf = await ensureCsrfToken();
  if (csrf) {
    headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(`${API_BASE}/api/v1${path}`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
    cache: 'no-store',
  });

  if (!res.ok) {
    let payload: Record<string, unknown> = {};
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      // ignore non-json body
    }
    throw new ApiError(
      res.status,
      typeof payload['code'] === 'string' ? payload['code'] : 'UPLOAD_FAILED',
      typeof payload['message'] === 'string'
        ? payload['message']
        : `Upload failed with status ${res.status}.`,
      typeof payload['details'] === 'object' && payload['details'] !== null
        ? (payload['details'] as Record<string, unknown>)
        : undefined,
    );
  }

  return (await res.json()) as T;
}
