import type { z } from 'zod';
import type { ErrorCode } from './common';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Who may call a route.
 * - `public`   — no credentials; a bearer token is ignored.
 * - `optional` — works anonymously; a valid bearer token personalises the result.
 * - `user`     — Supabase access token (any signed-in, non-blocked account).
 * - `partner`  — `user` + a partner record (status `active` unless `partnerStatuses` says otherwise).
 * - `admin`    — `user` + an active `admin_users` row with one of `roles`, at AAL2 (TOTP) when `mfaStaff` is on.
 * - `staff`    — team portal (ADR 0122): `user` + an active `admin_users` row at AAL2, any role; with
 *                `teamApp` also effective access to that app (disabled app → `feature_disabled`).
 * - `token`    — a one-time token in the body (email confirmation links); no session needed.
 * - `ghost`    — GhostBee session (ADR 0135): `Authorization: Bearer ghost_<token>`, never a
 *                Supabase JWT. Only `/ghost/*` routes use it.
 */
export type RouteAuth =
  | 'public'
  | 'optional'
  | 'user'
  | 'partner'
  | 'admin'
  | 'staff'
  | 'token'
  | 'ghost';

export interface RouteSpec {
  method: HttpMethod;
  /** Path relative to the version prefix, with `:param` placeholders. */
  path: string;
  auth: RouteAuth;
  summary: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
  /** Allowed staff roles (admin routes). */
  roles?: readonly string[];
  /** Team portal app the caller must have effective access to (`staff` routes, ADR 0122). */
  teamApp?: string;
  /** Allowed caller roles inside the team named by `:teamId`. */
  teamRoles?: readonly string[];
  /** Partner statuses allowed (default: `active`). */
  partnerStatuses?: readonly ('pending' | 'active' | 'paused' | 'rejected' | 'terminated')[];
  /** Also callable with a partner API key (`X-Api-Key`, scope `stats:read`). */
  apiKey?: boolean;
  /** `required`: the request must carry an Idempotency-Key header. */
  idempotency?: 'required' | 'optional';
  /** Business error codes this route can return (generic ones are implied). */
  errors?: readonly ErrorCode[];
  /** Rate limit hint, e.g. `10/min/ip`. */
  rateLimit?: string;
  /** Success status (default 200; 201 for creations). */
  status?: 200 | 201 | 202;
  /** Response may be cached by CDNs / clients (seconds). */
  cacheSeconds?: number;
  /** The response varies per visitor (e.g. country): cache privately, never in the shared edge cache. */
  privateCache?: boolean;
  /**
   * The response is localised from Accept-Language: shared caches key it per language
   * (`Vary: Accept-Language`, and the API's edge cache key includes the negotiated language).
   */
  localized?: boolean;
  /** Turnstile token required in the `X-Turnstile-Token` header. */
  captcha?: boolean;
}

/** Identity helper that keeps the literal types of a route definition. */
export const route = <const R extends RouteSpec>(r: R): R => r;

/* ------------------------------------------------------------------ type helpers */

type InOf<T> = T extends z.ZodType ? z.input<T> : never;

/** Path params a route needs (input shape). */
export type RouteParams<R extends RouteSpec> = InOf<R['params']>;
/** Query string a route accepts (input shape, before defaults). */
export type RouteQuery<R extends RouteSpec> = InOf<R['query']>;
/** Request body (input shape). */
export type RouteBody<R extends RouteSpec> = InOf<R['body']>;
/** Response body. */
export type RouteResponse<R extends RouteSpec> = z.output<R['response']>;

/** Everything a caller supplies for one request. */
export type RouteInput<R extends RouteSpec> = (R['params'] extends z.ZodType
  ? { params: RouteParams<R> }
  : { params?: never }) &
  (R['query'] extends z.ZodType ? { query?: RouteQuery<R> } : { query?: never }) &
  (R['body'] extends z.ZodType ? { body: RouteBody<R> } : { body?: never }) &
  (R['idempotency'] extends 'required' | 'optional'
    ? { idempotencyKey?: string }
    : { idempotencyKey?: never });

/** True when a call to the route must pass an input object. */
export type InputRequired<R extends RouteSpec> = R['params'] extends z.ZodType
  ? true
  : R['body'] extends z.ZodType
    ? true
    : false;
