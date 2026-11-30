/**
 * The route manifest of the lite client (lite.ts): the route tree of @ghostbee/shared reduced to what
 * a request needs (method, path, auth, idempotency / API-key flags), without the zod schemas.
 * `pnpm api:manifest` writes it to src/routes.gen.ts; a test fails when it is stale.
 */
import { type RouteSpec } from '@ghostbee/shared';

/** `[method, path, auth, flags?]`; flags: `i` = sends an Idempotency-Key, `k` = accepts an API key. */
export type ManifestRoute =
  | readonly [RouteSpec['method'], string, RouteSpec['auth']]
  | readonly [RouteSpec['method'], string, RouteSpec['auth'], string];

export interface ManifestTree {
  readonly [key: string]: ManifestRoute | ManifestTree;
}
