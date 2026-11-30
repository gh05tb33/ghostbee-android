/**
 * A client driven by a generated route manifest (no zod contract, no shared route registry): the
 * engine of `createApiClientLite` (every route, routes.gen.ts) and `createGhostClient` (the
 * `/v1/ghost/*` routes only, routes.ghost.gen.ts), so the GhostBee app never ships Roambee's full
 * route list.
 */
import type { ApiClient } from './client';
import { type ApiClientOptions, buildCallTree, createRequester, type ErrorBodyParser, type RouteCall } from './core';
import type { ManifestRoute, ManifestTree } from './route-manifest';

/** `{ error: { code, message, details?, requestId? } }` checked by shape (any string code). */
export const errorEnvelope: ErrorBodyParser = (body) => {
  const e = (body as { error?: unknown } | null | undefined)?.error;
  if (!e || typeof e !== 'object') return null;
  const { code, message, details, requestId } = e as Record<string, unknown>;
  if (typeof code !== 'string' || typeof message !== 'string') return null;
  return {
    code,
    message,
    details:
      details && typeof details === 'object' && !Array.isArray(details)
        ? (details as Record<string, unknown>)
        : undefined,
    requestId: typeof requestId === 'string' ? requestId : undefined,
  };
};

const toCall = (v: unknown): RouteCall | null => {
  if (!Array.isArray(v)) return null;
  const [method, path, auth, flags = ''] = v as unknown as ManifestRoute;
  return {
    method,
    path,
    auth,
    ...(flags.includes('i') ? { idempotency: 'optional' as const } : {}),
    ...(flags.includes('k') ? { apiKey: true } : {}),
  };
};

/** The call tree of `manifest` (typed as the full ApiClient; only the manifest's routes exist). */
export function createManifestClient(
  options: Omit<ApiClientOptions, 'validate'>,
  manifest: ManifestTree,
): ApiClient {
  const request = createRequester(options, errorEnvelope);
  const tree = buildCallTree(manifest as Record<string, unknown>, toCall, request);
  return { ...tree, request } as unknown as ApiClient;
}
