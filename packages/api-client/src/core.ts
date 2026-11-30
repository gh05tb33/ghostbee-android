/**
 * Request logic of the API client, without the route registry: `createApiClient` (client.ts) runs
 * it over the zod contract in @ghostbee/shared, `createApiClientLite` (lite.ts) over the generated
 * route manifest, so a web bundle can call the API without shipping every schema.
 */
import type { RouteSpec } from '@ghostbee/shared';
// Leaf module (no zod, no route registry): the lite and Ghost clients must not pull in the shared
// root at run time (test/bundle-graph.test.ts in apps/ghost-android).
import { API_KEY_HEADER, CLIENT_HEADER, IDEMPOTENCY_HEADER } from '@ghostbee/shared/constants';
import { ApiError } from './errors';

/** Minimal fetch signature — satisfied by browsers, React Native, Node 18+ and Workers (incl. service bindings). */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

type MaybePromise<T> = T | Promise<T>;

export interface ApiClientOptions {
  /** e.g. `https://api.roambee.io/v1`, `/api/v1` (same-origin web hosts) or `http://localhost:8787/v1`. */
  baseUrl: string;
  /** Returns the current Supabase access token (or null when signed out). Called per request. */
  getAccessToken?: () => MaybePromise<string | null | undefined>;
  /** Partner API key (`rbk_live_…`), sent only to routes that accept one. */
  apiKey?: string;
  /** Custom fetch: a Workers service binding (`env.API.fetch.bind(env.API)`), a test mock, … */
  fetch?: FetchLike;
  /** Validate responses with the zod schemas (recommended in development and tests). */
  validate?: boolean;
  /** `ios/1.4.0`, `android/1.4.0`, `web/<build>` → X-Roambee-Client. */
  client?: string;
  /** Extra headers on every request (e.g. Accept-Language). */
  headers?: Record<string, string> | (() => MaybePromise<Record<string, string>>);
  /** Per-request timeout in ms (default 30 000; 0 disables). */
  timeoutMs?: number;
  /**
   * Called on a 401 from an authenticated route. Return true after refreshing the session to retry
   * the request once with a fresh token.
   */
  onUnauthorized?: (error: ApiError) => MaybePromise<boolean | undefined>;
  /** `same-origin` / `include` for cookie-based web hosts; default: fetch default. */
  credentials?: RequestCredentials;
}

export interface CallOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Cloudflare Turnstile token for routes that require one. */
  captchaToken?: string;
  /** Timeout of this call in ms (overrides the client's `timeoutMs`; 0 disables). */
  timeoutMs?: number;
}

/**
 * What a request needs from a route definition. The zod `response` schema is only read when the
 * client validates responses.
 */
export type RouteCall = Pick<RouteSpec, 'method' | 'path' | 'auth' | 'idempotency' | 'apiKey'> & {
  response?: RouteSpec['response'];
};

/** The parsed `{ error: { code, message, details?, requestId? } }` envelope, or null. */
export type ErrorBodyParser = (body: unknown) => {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  requestId?: string;
} | null;

/* ------------------------------------------------------------------ helpers */

const defaultFetch: FetchLike = (input, init) => globalThis.fetch(input, init);

/** RFC 4122 v4; falls back to getRandomValues / Math.random where randomUUID is missing (older Hermes). */
export function uuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function buildPath(path: string, params?: Record<string, unknown>): string {
  return path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const v = params?.[name];
    if (v === undefined || v === null || v === '') {
      throw new ApiError({
        status: 0,
        code: 'bad_request',
        message: `Missing path param "${name}"`,
      });
    }
    return encodeURIComponent(String(v));
  });
}

/** Manual query encoding (React Native's URLSearchParams is incomplete). */
export function buildQuery(query?: Record<string, unknown>): string {
  if (!query) return '';
  const parts: string[] = [];
  const add = (k: string, v: unknown) => {
    if (v === undefined || v === null) return;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  };
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) for (const item of v) add(k, item);
    else add(k, v);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

function withTimeout(signal: AbortSignal | undefined, ms: number) {
  if (!ms) return { signal, timedOut: () => false, done: () => {} };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), ms);
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    timedOut: () => ctrl.signal.aborted && !signal?.aborted,
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function retryAfter(res: Response): number | undefined {
  const v = res.headers.get('retry-after');
  const n = v ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
}

async function toError(res: Response, parseErrorBody: ErrorBodyParser): Promise<ApiError> {
  const body = await readJson(res);
  const requestId = res.headers.get('x-request-id') ?? undefined;
  const e = parseErrorBody(body);
  if (e) {
    return new ApiError({
      status: res.status,
      code: e.code,
      message: e.message,
      details: e.details,
      requestId: e.requestId ?? requestId,
      retryAfter: retryAfter(res),
    });
  }
  // Unknown error codes from a newer server, or a non-JSON error page.
  const raw = (body as { error?: { code?: unknown; message?: unknown } } | undefined)?.error;
  return new ApiError({
    status: res.status,
    code: typeof raw?.code === 'string' ? raw.code : `http_${res.status}`,
    message: typeof raw?.message === 'string' ? raw.message : res.statusText || 'Request failed',
    requestId,
    retryAfter: retryAfter(res),
  });
}

/* ------------------------------------------------------------------ client */

/** The request function shared by both clients. */
export function createRequester(
  options: ApiClientOptions,
  parseErrorBody: ErrorBodyParser,
): (route: RouteCall, input?: unknown, callOptions?: CallOptions) => Promise<unknown> {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? defaultFetch;
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function request(
    route: RouteCall,
    input?: unknown,
    callOptions: CallOptions = {},
  ): Promise<unknown> {
    const i = (input ?? {}) as {
      params?: Record<string, unknown>;
      query?: Record<string, unknown>;
      body?: unknown;
      idempotencyKey?: string;
    };
    const url = `${base}${buildPath(route.path, i.params)}${buildQuery(i.query)}`;
    const idempotencyKey = route.idempotency ? (i.idempotencyKey ?? uuid()) : undefined;

    const send = async (): Promise<Response> => {
      const extra =
        typeof options.headers === 'function' ? await options.headers() : options.headers;
      const headers: Record<string, string> = { Accept: 'application/json', ...extra };
      if (i.body !== undefined) headers['Content-Type'] = 'application/json';
      if (options.client) headers[CLIENT_HEADER] = options.client;
      if (idempotencyKey) headers[IDEMPOTENCY_HEADER] = idempotencyKey;
      if (callOptions.captchaToken) headers['X-Turnstile-Token'] = callOptions.captchaToken;
      if (route.auth !== 'public' && route.auth !== 'token' && options.getAccessToken) {
        const token = await options.getAccessToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      if (route.apiKey && options.apiKey && !headers.Authorization) {
        headers[API_KEY_HEADER] = options.apiKey;
      }
      Object.assign(headers, callOptions.headers);

      const ms = callOptions.timeoutMs ?? timeoutMs;
      const t = withTimeout(callOptions.signal, ms);
      try {
        return await doFetch(url, {
          method: route.method,
          headers,
          body: i.body === undefined ? undefined : JSON.stringify(i.body),
          signal: t.signal,
          ...(options.credentials ? { credentials: options.credentials } : {}),
        });
      } catch (cause) {
        const timedOut = t.timedOut();
        throw new ApiError({
          status: 0,
          code: timedOut ? 'timeout' : callOptions.signal?.aborted ? 'aborted' : 'network_error',
          message: timedOut ? `Request timed out after ${ms} ms` : 'Network request failed',
          cause,
        });
      } finally {
        t.done();
      }
    };

    let res = await send();
    if (!res.ok) {
      let err = await toError(res, parseErrorBody);
      if (res.status === 401 && route.auth !== 'public' && options.onUnauthorized) {
        if (await options.onUnauthorized(err)) {
          res = await send();
          if (!res.ok) err = await toError(res, parseErrorBody);
          else return parse(route, res);
        }
      }
      throw err;
    }
    return parse(route, res);
  }

  async function parse(route: RouteCall, res: Response): Promise<unknown> {
    const data = await readJson(res);
    if (!options.validate || !route.response) return data;
    const result = route.response.safeParse(data);
    if (!result.success) {
      throw new ApiError({
        status: res.status,
        code: 'invalid_response',
        message: `Response of ${route.method} ${route.path} does not match the contract`,
        details: { issues: result.error.issues },
        requestId: res.headers.get('x-request-id') ?? undefined,
      });
    }
    return result.data;
  }

  return request;
}

/**
 * Mirrors a tree of routes as a tree of async functions. `leaf(v)` returns the route of a leaf, or
 * null for an inner node.
 */
export function buildCallTree(
  tree: Record<string, unknown>,
  leaf: (v: unknown) => RouteCall | null,
  request: (route: RouteCall, input?: unknown, o?: CallOptions) => Promise<unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(tree).map(([k, v]) => {
      const r = leaf(v);
      return [
        k,
        r
          ? (input?: unknown, o?: CallOptions) => request(r, input, o)
          : buildCallTree(v as Record<string, unknown>, leaf, request),
      ];
    }),
  );
}
