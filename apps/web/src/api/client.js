let memoryAccessToken = null;
let refreshInFlight = null;
let onUnauthorizedHandler = null;

export function setAccessToken(token) {
  memoryAccessToken = token || null;
}

export function getAccessToken() {
  return memoryAccessToken;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

async function attemptRefresh() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = fetch('/api/v1/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  })
    .then(async (res) => {
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = await res.json();
      setAccessToken(data.accessToken);
      return data;
    })
    .catch(() => {
      setAccessToken(null);
      return null;
    })
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

export class ApiError extends Error {
  constructor(message, status, code = 'API_ERROR', details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * Authenticated fetch wrapper targeting /api/v1 with in-memory JWT Bearer auth
 * and automatic silent refresh on 401 token expiry.
 */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers = {}, isFormData = false, _retried = false } = options;

  const finalHeaders = { ...headers };
  if (memoryAccessToken) {
    finalHeaders.Authorization = `Bearer ${memoryAccessToken}`;
  }
  if (!isFormData && body !== undefined && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(path.startsWith('/api') ? path : `/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: finalHeaders,
    body: body === undefined ? undefined : isFormData ? body : JSON.stringify(body),
  });

  if (
    res.status === 401 &&
    !_retried &&
    !path.includes('/auth/login') &&
    !path.includes('/auth/refresh') &&
    !path.includes('/auth/register')
  ) {
    const refreshed = await attemptRefresh();
    if (refreshed?.accessToken) {
      return apiRequest(path, { ...options, _retried: true });
    }
    onUnauthorizedHandler?.();
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const errObj = payload?.error || {};
    throw new ApiError(
      errObj.message || `Request failed (${res.status})`,
      res.status,
      errObj.code || 'API_ERROR',
      errObj.details || null,
    );
  }

  return payload;
}

export async function apiDownload(path, fallbackFileName = 'document') {
  const headers = {};
  if (memoryAccessToken) headers.Authorization = `Bearer ${memoryAccessToken}`;
  const res = await fetch(path.startsWith('/api') ? path : `/api/v1${path}`, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) throw new ApiError('Failed to download file', res.status);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fallbackFileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
