/**
 * The in-app update on the real platform: lib/update.ts (when, what latest.json may say) +
 * modules/ghost-update (download, verify, install) + the prefs in expo-secure-store.
 *
 * Release builds know exactly one place: https://ghostbee.io/download/ (latest.json and the APK).
 * `EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN` (test builds only, README "Test the in-app update")
 * points the check at a loopback test server instead (http://127.0.0.1:<port>, via adb reverse);
 * the native module needs the same variable at build time to accept that origin. It must stay the
 * literal `process.env.EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN ? … : null`: a release build inlines it
 * as `undefined` and folds the branch away (test/update-release.test.ts), and
 * scripts/check-no-gms.mjs fails an APK that still contains its tag (UPDATE_TEST_TAG).
 */
import * as SecureStore from 'expo-secure-store';
import { GhostUpdate } from '../../modules/ghost-update';
import { DOWNLOAD_PREFIX, LATEST_URL, parsePrefs, type UpdatePrefs } from '../lib/update';

const TEST = process.env.EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN
  ? {
      tag: 'ghostbee-update-test',
      latest: `${process.env.EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN}/download/latest.json`,
      prefix: `${process.env.EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN}/download/`,
    }
  : null;

/** Where the check looks (release: always LATEST_URL). */
export const UPDATE_LATEST_URL: string = TEST ? TEST.latest : LATEST_URL;
/** Allowed APK URL prefixes (release: only DOWNLOAD_PREFIX). */
export const UPDATE_PREFIXES: readonly string[] = TEST
  ? [DOWNLOAD_PREFIX, TEST.prefix]
  : [DOWNLOAD_PREFIX];

export const updateNative = GhostUpdate;

const KEY = 'ghost.update.v1';

export async function loadUpdatePrefs(): Promise<UpdatePrefs> {
  try {
    return parsePrefs(await SecureStore.getItemAsync(KEY));
  } catch {
    return parsePrefs(null);
  }
}

export async function saveUpdatePrefs(p: UpdatePrefs): Promise<void> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(p)).catch(() => {});
}
