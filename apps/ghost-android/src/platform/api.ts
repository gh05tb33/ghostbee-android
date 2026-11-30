/**
 * The one API client: ghostbee.io/api/v1 (or the dev override), Ghost tokens only, no
 * analytics or device headers. Sends `X-Roambee-Client: ghostbee-android/<version>` (allowlisted by
 * the ghost Worker; no device data) and the platform's default User-Agent.
 *
 * DEMO mode (`EXPO_PUBLIC_GHOST_DEMO=1`, dev builds only): an in-memory fake of the same API
 * (src/demo/fake-api.ts), no network at all. The guard must stay the literal
 * `__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1'`: in a release build Metro inlines
 * `__DEV__` as false and folds the branch away before it collects dependencies, so src/demo is not
 * in the bundle (test/demo-release.test.ts runs that transform on this file).
 */
import { createGhostClient, type GhostClient } from '@ghostbee/api-client/ghost';
import { CLIENT_ID, resolveApiBase } from '../lib/config';
import { sessionStore } from './storage';

export const API_BASE = resolveApiBase(process.env.EXPO_PUBLIC_GHOST_API_URL, __DEV__);

function createApi(): GhostClient {
  if (__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1') {
    const demo = require('../demo/fake-api') as typeof import('../demo/fake-api');
    return demo.createDemoGhostClient({ getGhostToken: () => sessionStore.token() });
  }
  return createGhostClient({
    baseUrl: API_BASE,
    client: CLIENT_ID,
    timeoutMs: 20_000,
    getGhostToken: () => sessionStore.token(),
  });
}

export const api = createApi();
