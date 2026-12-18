import type { User } from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};
export const setSessionLostHandler = (fn: () => void) => {
  onSessionLost = fn;
};

type SessionResponse = { user: User; accessToken: string };

let refreshInFlight: Promise<SessionResponse | null> | null = null;

/** Exchanges the httpOnly refresh cookie for a new access token. Concurrent calls share one request. */
export function refreshSession(): Promise<SessionResponse | null> {
  refreshInFlight ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as SessionResponse;
      accessToken = data.accessToken;
      return data;
    })
    .catch(() => null)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

type Query = Record<string, string | number | boolean | undefined | null>;

interface Options {
  method?: string;
  body?: unknown;
  query?: Query;
  form?: FormData;
}

function buildUrl(path: string, query?: Query) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const qs = params.toString();
  return `/api${path}${qs ? `?${qs}` : ''}`;
}

async function send(path: string, opts: Options): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  return fetch(buildUrl(path, opts.query), { method: opts.method ?? 'GET', headers, body, credentials: 'same-origin' });
}

async function request(path: string, opts: Options = {}): Promise<Response> {
  let res = await send(path, opts);
  if (res.status === 401 && !path.startsWith('/auth/')) {
    const session = await refreshSession();
    if (session) res = await send(path, opts);
    else {
      onSessionLost?.();
    }
  }
  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      /* non-JSON error body */
    }
    // Some errors come from the hosting platform rather than the API (for example Vercel rejecting a
    // request over 4.5 MB), so they have no JSON body. Always give a readable message.
    const fallback =
      res.status === 413
        ? 'The file is too large for this server. Try a smaller file.'
        : res.status >= 500
          ? 'The server could not complete the request. Try again in a moment.'
          : res.statusText || `Request failed (${res.status})`;
    throw new ApiError(res.status, payload.error?.code ?? 'ERROR', payload.error?.message || fallback, payload.error?.details);
  }
  return res;
}

async function json<T>(path: string, opts?: Options): Promise<T> {
  const res = await request(path, opts);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  get: <T>(path: string, query?: Query) => json<T>(path, { query }),
  post: <T>(path: string, body?: unknown) => json<T>(path, { method: 'POST', body: body ?? {} }),
  put: <T>(path: string, body?: unknown) => json<T>(path, { method: 'PUT', body: body ?? {} }),
  patch: <T>(path: string, body: unknown) => json<T>(path, { method: 'PATCH', body }),
  delete: <T = void>(path: string, body?: unknown) => json<T>(path, { method: 'DELETE', body }),
  upload: <T>(path: string, form: FormData) => json<T>(path, { method: 'POST', form }),

  /** Downloads an authenticated file by fetching it as a blob (the token cannot go in a plain link). */
  async download(path: string, fallbackName: string) {
    const res = await request(path);
    const blob = await res.blob();
    const match = /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') ?? '');
    const name = match ? decodeURIComponent(match[1]) : fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
