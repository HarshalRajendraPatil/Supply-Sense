let memoryAccessToken = null;
let refreshInFlight = null;
let onUnauthorizedHandler = null;
let sessionGeneration = 0;

export function setAccessToken(token) {
  memoryAccessToken = token || null;
}

export function bumpSessionGeneration() {
  sessionGeneration += 1;
}

export function getAccessToken() {
  return memoryAccessToken;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorizedHandler = fn;
}

export async function attemptRefresh() {
  if (refreshInFlight) return refreshInFlight;
  const startGen = sessionGeneration;
  refreshInFlight = fetch('/api/v1/auth/refresh', {
    method: 'POST',
    credentials: 'include',
  })
    .then(async (res) => {
      if (startGen !== sessionGeneration) return null;
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = await res.json();
      if (startGen !== sessionGeneration) return null;
      setAccessToken(data.accessToken);
      return data;
    })
    .catch(() => {
      if (startGen === sessionGeneration) setAccessToken(null);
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

export async function apiDownload(path, fallbackFileName = 'document', _retried = false) {
  const headers = {};
  if (memoryAccessToken) headers.Authorization = `Bearer ${memoryAccessToken}`;
  const res = await fetch(path.startsWith('/api') ? path : `/api/v1${path}`, {
    credentials: 'include',
    headers,
  });
  if (res.status === 401 && !_retried) {
    const refreshed = await attemptRefresh();
    if (refreshed?.accessToken) {
      return apiDownload(path, fallbackFileName, true);
    }
    onUnauthorizedHandler?.();
  }
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new ApiError(
      payload?.error?.message || `Failed to download file (${res.status})`,
      res.status,
      payload?.error?.code || 'DOWNLOAD_ERROR',
    );
  }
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

/** Fetches a protected binary resource (e.g. inline image preview) as a Blob with 401 refresh. */
export async function apiFetchBlob(path, _retried = false) {
  const headers = {};
  if (memoryAccessToken) headers.Authorization = `Bearer ${memoryAccessToken}`;
  const res = await fetch(path.startsWith('/api') ? path : `/api/v1${path}`, {
    credentials: 'include',
    headers,
  });
  if (res.status === 401 && !_retried) {
    const refreshed = await attemptRefresh();
    if (refreshed?.accessToken) {
      return apiFetchBlob(path, true);
    }
    onUnauthorizedHandler?.();
  }
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new ApiError(
      payload?.error?.message || `Failed to load file preview (${res.status})`,
      res.status,
      payload?.error?.code || 'PREVIEW_ERROR',
    );
  }
  return res.blob();
}

/**
 * Parses an SSE chunk buffer into `{ event, data }` frames, ignoring comment heartbeats.
 */
function parseSseFrames(buffer) {
  const chunks = buffer.split(/\r?\n\r?\n/);
  const remainder = chunks.pop() || '';
  const frames = [];

  for (const chunk of chunks) {
    let eventName = 'message';
    const dataLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length > 0) {
      const rawData = dataLines.join('\n');
      try {
        frames.push({ event: eventName, data: JSON.parse(rawData) });
      } catch {
        frames.push({ event: eventName, data: rawData });
      }
    }
  }

  return { frames, remainder };
}

/**
 * Authenticated Server-Sent Events consumer using `fetch()` streaming instead of
 * native `EventSource` so the in-memory Bearer JWT header stays strictly off URLs.
 * Automatically refreshes on 401 and reconnects with exponential backoff.
 */
export function apiEventStream(path, { onEvent, onStatus, signal } = {}) {
  const url = path.startsWith('/api') ? path : `/api/v1${path}`;
  let attempt = 0;
  let consecutive401 = 0;
  let stopped = false;
  const localController = new AbortController();
  const abortHandler = () => localController.abort();
  signal?.addEventListener('abort', abortHandler, { once: true });

  const stopCheck = () => stopped || Boolean(signal?.aborted) || localController.signal.aborted;

  async function sleep(ms) {
    if (stopCheck()) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      localController.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }

  async function connectLoop() {
    while (!stopCheck()) {
      onStatus?.(attempt === 0 ? 'connecting' : 'reconnecting');
      try {
        const headers = { Accept: 'text/event-stream' };
        if (memoryAccessToken) headers.Authorization = `Bearer ${memoryAccessToken}`;

        const res = await fetch(url, {
          method: 'GET',
          credentials: 'include',
          headers,
          signal: localController.signal,
        });

        if (res.status === 401) {
          consecutive401 += 1;
          if (consecutive401 > 1) {
            onStatus?.('disconnected');
            onUnauthorizedHandler?.();
            return;
          }
          const refreshed = await attemptRefresh();
          if (!refreshed?.accessToken) {
            onStatus?.('disconnected');
            onUnauthorizedHandler?.();
            return;
          }
          continue;
        }

        if (!res.ok || !res.body) {
          throw new Error(`SSE stream failed (${res.status})`);
        }

        attempt = 0;
        consecutive401 = 0;
        onStatus?.('connected');

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopCheck()) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { frames, remainder } = parseSseFrames(buffer);
          buffer = remainder;
          for (const frame of frames) {
            onEvent?.(frame.event, frame.data);
          }
        }
      } catch (err) {
        if (stopCheck() || err?.name === 'AbortError') break;
        onStatus?.('reconnecting');
      }

      if (stopCheck()) break;
      attempt += 1;
      await sleep(Math.min(15_000, 1_000 * 2 ** Math.min(attempt - 1, 4)));
    }
    onStatus?.('disconnected');
  }

  connectLoop();
  return () => {
    stopped = true;
    localController.abort();
    signal?.removeEventListener('abort', abortHandler);
  };
}
