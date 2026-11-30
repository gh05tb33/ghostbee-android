/**
 * Build-time configuration. The only server the app ever talks to is the Ghost API behind
 * ghostbee.io (`GHOST_API_BASE`; the ghost Worker forwards /api/v1/ghost/* to the API without
 * IP, user agent or country, ADR 0135 amendment 2026-11-29).
 *
 * `EXPO_PUBLIC_GHOST_API_URL` (inlined by Metro at build time) overrides the base, e.g.
 * `http://10.0.2.2:8795/api` for the ghost site's local `wrangler dev` from the Android emulator.
 * Release builds accept only https; http is accepted only in dev builds and only for localhost /
 * 127.0.0.1 / 10.0.2.2 (the network security config allows cleartext to exactly these with
 * GHOST_DEV=1).
 */
import { GHOST_API_BASE } from '@ghostbee/shared/ghost';

export const APP_VERSION = '0.3.0';
/** `X-Roambee-Client`, the only non-standard header (allowlisted by the ghost Worker). */
export const CLIENT_ID = `ghostbee-android/${APP_VERSION}`;
export const SUPPORT_EMAIL = 'support@roambee.io';
export const GHOST_SITE = 'https://ghostbee.io';
export const MAIN_SITE = 'https://roambee.io';
/** Filled at release (README: verify the signature). */
export const SOURCE_URL: string | null = null;
/**
 * SHA-256 of the release signing certificate (public): shown under Settings › About so users can
 * compare it with ghostbee.io/guide/download, Obtainium or AppVerifier. Same value as
 * apps/ghost/src/worker/assetlinks.ts and the API var GHOST_ANDROID_CERT_SHA256.
 */
export const SIGNING_CERT_SHA256: string | null =
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53';

const DEV_HOSTS = new Set(['localhost', '127.0.0.1', '10.0.2.2']);

/**
 * The `/api/v1` base for createGhostClient from an optional override (`…/api`, with or without
 * `/v1`). Throws on a base a build must never use.
 */
export function resolveApiBase(raw: string | undefined, dev: boolean): string {
  const v = raw?.trim();
  if (!v) return GHOST_API_BASE;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new Error(`EXPO_PUBLIC_GHOST_API_URL is not a URL: ${v}`);
  }
  const host = url.hostname;
  if (url.protocol === 'http:') {
    if (!dev || !DEV_HOSTS.has(host))
      throw new Error(
        'EXPO_PUBLIC_GHOST_API_URL: http is allowed only in dev builds, to localhost',
      );
  } else if (url.protocol !== 'https:') {
    throw new Error('EXPO_PUBLIC_GHOST_API_URL must be https');
  }
  if (url.username || url.password || url.search || url.hash)
    throw new Error('EXPO_PUBLIC_GHOST_API_URL must be a plain base URL');
  const path = url.pathname.replace(/\/+$/, '');
  const base = `${url.protocol}//${url.host}${path}`;
  return base.endsWith('/v1') ? base : `${base}/v1`;
}
