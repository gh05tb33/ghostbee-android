/**
 * FLAG_SECURE while a secret is on screen (recovery phrase, phrase input, activation code), with a
 * counter so overlapping screens don't switch it off early. Clipboard and Settings intents through
 * the same local module (modules/ghost-secure).
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { GhostSecure } from '../../modules/ghost-secure';
import { createSensitiveClipboard } from '../lib/sensitive-clipboard';

let secureCount = 0;
/** Resolves once the native call for the current count has answered (it is async). */
const apply = (): Promise<unknown> => {
  // DEMO mode (dev builds only, platform/api.ts): every phrase and code on screen is fake, so
  // screenshots stay allowed for the screen tour. Same literal guard as platform/api.ts: a release
  // build folds this to `secureCount > 0` (test/demo-release.test.ts).
  const on = __DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1' ? false : secureCount > 0;
  return GhostSecure ? GhostSecure.setSecure(on).catch(() => false) : Promise.resolve(true);
};

/**
 * Blocks screenshots, screen recording and the Recents thumbnail while mounted (and `on`).
 *
 * Returns `ready`: false until the native FLAG_SECURE call has answered. Screens render a
 * placeholder instead of the secret (phrase words, activation code) while it is false, so the
 * first frame (and a Recents thumbnail taken at once) never shows it unprotected.
 */
export function useSecureScreen(on = true): boolean {
  // Nothing to wait for: not secret, no native module (tests), or DEMO mode (folded to false in a
  // release build, like `apply`).
  const instant = !on || !GhostSecure || (__DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1');
  const [ready, setReady] = useState(instant);
  useEffect(() => {
    if (!on) {
      setReady(true);
      return;
    }
    let live = true;
    secureCount++;
    if (!instant) setReady(false);
    void apply().then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
      secureCount = Math.max(0, secureCount - 1);
      void apply();
    };
  }, [on, instant]);
  return instant || ready;
}

export const clipboard = createSensitiveClipboard(GhostSecure);
AppState.addEventListener('change', (s) => {
  if (s === 'active') void clipboard.onForeground();
});

/** Starts the first Settings action that exists; false when none could be opened. */
export async function openSettings(actions: string[]): Promise<boolean> {
  if (!GhostSecure) return false;
  try {
    return (await GhostSecure.openSettings(actions)) !== '';
  } catch {
    return false;
  }
}

/** This app's App info screen (Permissions › Network); false when it could not be opened. */
export async function openAppSettings(): Promise<boolean> {
  if (!GhostSecure?.openAppSettings) return false;
  try {
    return await GhostSecure.openAppSettings();
  } catch {
    return false;
  }
}

export interface EsimReadiness {
  /** False: eSIM support is off (GrapheneOS toggle) or the phone has no eSIM. Null: unknown. */
  euiccEnabled: boolean | null;
  /** False: a secondary user / profile (eSIMs are added in the Owner user). Null: unknown. */
  systemUser: boolean | null;
}

/** eSIM readiness of this phone (no permission); unknown when the native module is missing. */
export async function esimReadiness(): Promise<EsimReadiness> {
  const unknown = { euiccEnabled: null, systemUser: null };
  if (!GhostSecure?.esimStatus) return unknown;
  try {
    const r = await GhostSecure.esimStatus();
    return {
      euiccEnabled: typeof r?.euiccEnabled === 'boolean' ? r.euiccEnabled : null,
      systemUser: typeof r?.systemUser === 'boolean' ? r.systemUser : null,
    };
  } catch {
    return unknown;
  }
}
