/**
 * Passkeys through Android Credential Manager (react-native-passkey). The Play Services bridge of
 * androidx.credentials is excluded from the build (plugins/with-ghost-hardening.js), so this works
 * only through the Android 14+ framework API with a third-party provider (Bitwarden, Proton Pass,
 * KeePassDX…), which is what GrapheneOS has. RP ID ghostbee.io; the site's assetlinks.json
 * must list this app's signing certificate (get_login_creds) and the API must accept its
 * `android:apk-key-hash:` origin (GHOST_ANDROID_CERT_SHA256).
 *
 * DEMO mode (dev builds only, platform/api.ts): a fake authenticator (src/demo/passkeys.ts) so the
 * passkey screens work on any emulator. Same literal guard as platform/api.ts: folded away in a
 * release build.
 */
import type { GhostClient } from '@ghostbee/api-client/ghost';
import type { GhostPasskey, GhostSessionToken } from '@ghostbee/shared/ghost';
import { Platform } from 'react-native';
import { Passkey } from 'react-native-passkey';
import { creationJson, requestJson, toAssertion, toAttestation } from '../lib/passkey-json';

type DemoPasskeys = typeof import('../demo/passkeys');

export function passkeysSupported(): boolean {
  if (__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1') return true;
  if (Platform.OS !== 'android' || Number(Platform.Version) < 34) return false;
  try {
    return Passkey.isSupported();
  } catch {
    return false;
  }
}

export async function addPasskey(api: GhostClient): Promise<GhostPasskey> {
  if (__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1')
    return (require('../demo/passkeys') as DemoPasskeys).demoAddPasskey(api);
  const opts = await api.passkey.registerOptions();
  const raw = await Passkey.create(creationJson(opts.publicKey) as never);
  return api.passkey.registerVerify({
    body: { challengeId: opts.challengeId, credential: toAttestation(raw) },
  });
}

export async function signInWithPasskey(api: GhostClient): Promise<GhostSessionToken> {
  if (__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1')
    return (require('../demo/passkeys') as DemoPasskeys).demoSignInWithPasskey(api);
  const opts = await api.passkey.signinOptions();
  const raw = await Passkey.get(requestJson(opts.publicKey) as never);
  return api.passkey.signinVerify({
    body: { challengeId: opts.challengeId, credential: toAssertion(raw) },
  });
}
