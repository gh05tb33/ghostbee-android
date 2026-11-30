/**
 * expo-secure-store backend (Android Keystore) for lib/session-store, the phrase-check state and
 * the language choice.
 */
import * as SecureStore from 'expo-secure-store';
import { createPhraseCheckStore } from '../lib/phrase-check';
import { createSessionStore, LOCALE_KEY, type SecureKV } from '../lib/session-store';

const kv: SecureKV = {
  getItemAsync: (k) => SecureStore.getItemAsync(k),
  setItemAsync: (k, v) => SecureStore.setItemAsync(k, v),
  deleteItemAsync: (k) => SecureStore.deleteItemAsync(k),
};

export const sessionStore = createSessionStore(kv);

export async function loadLocaleChoice(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(LOCALE_KEY);
  } catch {
    return null;
  }
}

export async function saveLocaleChoice(locale: string): Promise<void> {
  await SecureStore.setItemAsync(LOCALE_KEY, locale).catch(() => {});
}

/** "Recovery phrase checked?" per handle (lib/phrase-check.ts); never the phrase itself. */
export const phraseCheckStore = createPhraseCheckStore(kv);
