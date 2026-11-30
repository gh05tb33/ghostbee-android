/**
 * GhostBee client (ADR 0135): the `/v1/ghost/*` routes only, authenticated with a Ghost
 * session token (`ghost_…`), never a Supabase token. Driven by the ghost-only route manifest
 * (routes.ghost.gen.ts): the app ships neither the zod contract nor Roambee's other routes.
 *
 *   const ghost = createGhostClient({ baseUrl: 'https://ghostbee.io/api/v1', getGhostToken });
 *
 * The base is always ghostbee.io/api/v1 (GHOST_API_BASE): the ghost Worker forwards to the API
 * without IP / user agent; api.roambee.io/v1/ghost/* answers 404 (ADR 0135 amendment 2026-11-29).
 *   const pow = await ghost.pow();
 *   const s = await ghost.signup({ body: { handle, phraseProof, pow: solve(pow) } });
 */
import { GHOST_TOKEN_PREFIX } from '@ghostbee/shared/ghost';
import type { ApiClient } from './client';
import type { ApiClientOptions } from './core';
import { createManifestClient } from './manifest-client';
import { GHOST_ROUTE_MANIFEST } from './routes.ghost.gen';

type MaybePromise<T> = T | Promise<T>;

export interface GhostClientOptions
  extends Omit<ApiClientOptions, 'getAccessToken' | 'apiKey' | 'validate' | 'credentials'> {
  /** The stored Ghost session token (`ghost_…`), or null when signed out. */
  getGhostToken?: () => MaybePromise<string | null | undefined>;
}

export type GhostClient = Omit<ApiClient['ghost'], 'admin'>;

export function createGhostClient(opts: GhostClientOptions): GhostClient {
  const { getGhostToken, ...rest } = opts;
  const api = createManifestClient(
    {
      ...rest,
      // Anything that is not a Ghost token is never sent.
      getAccessToken: async () => {
        const t = await getGhostToken?.();
        return t?.startsWith(GHOST_TOKEN_PREFIX) ? t : null;
      },
    },
    GHOST_ROUTE_MANIFEST,
  );
  return api.ghost;
}
