/**
 * "Is the recovery phrase checked?" (owner 2026-11-29): the 3-word confirmation after signup is
 * optional, so the app remembers per handle whether the phrase was ever proven, and reminds
 * (never blocks) until it is. Stored in encrypted storage (expo-secure-store) next to the session;
 * the phrase itself is NEVER stored. The backend is injected (unit-tested without native code).
 *
 * Counts as checked: the optional 3-word check at signup / rotation, a successful "Check your
 * recovery phrase" (phrase sign-in), a restore or re-auth with the phrase. A rotation starts the
 * new phrase unchecked.
 */
import type { SecureKV } from './session-store';

export interface PhraseCheckState {
  checked: boolean;
  /** "Later": the banner stays hidden until then (ms). */
  snoozeUntil: number | null;
  /** The one-time card after the first purchase / top-up was shown. */
  purchaseCardShown: boolean;
}

export const SNOOZE_MS = 3 * 24 * 3600_000;
export const UNCHECKED: PhraseCheckState = {
  checked: false,
  snoozeUntil: null,
  purchaseCardShown: false,
};

/** SecureStore keys allow [A-Za-z0-9._-]; handles are [a-z0-9_-]. */
export const phraseCheckKey = (handle: string) =>
  `ghost.phraseCheck.v1.${handle.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;

/** The banner (Account, Plans): unchecked and not snoozed. */
export const reminderVisible = (s: PhraseCheckState, now: number) =>
  !s.checked && (s.snoozeUntil === null || now >= s.snoozeUntil);

/** The one-time card after the first paid order / top-up: unchecked and not shown before. */
export const purchaseCardVisible = (s: PhraseCheckState) => !s.checked && !s.purchaseCardShown;

export const snoozed = (s: PhraseCheckState, now: number): PhraseCheckState => ({
  ...s,
  snoozeUntil: now + SNOOZE_MS,
});

function parse(raw: string | null): PhraseCheckState {
  if (!raw) return { ...UNCHECKED };
  try {
    const v = JSON.parse(raw) as Partial<PhraseCheckState>;
    return {
      checked: v.checked === true,
      snoozeUntil: typeof v.snoozeUntil === 'number' ? v.snoozeUntil : null,
      purchaseCardShown: v.purchaseCardShown === true,
    };
  } catch {
    return { ...UNCHECKED };
  }
}

/** Per-handle state with change notifications (the banner on several screens follows it). */
export function createPhraseCheckStore(kv: SecureKV) {
  const cache = new Map<string, PhraseCheckState>();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of listeners) l();
  };
  const write = async (handle: string, s: PhraseCheckState) => {
    cache.set(handle, s);
    emit();
    await kv.setItemAsync(phraseCheckKey(handle), JSON.stringify(s)).catch(() => {});
  };
  return {
    async load(handle: string): Promise<PhraseCheckState> {
      const c = cache.get(handle);
      if (c) return c;
      let raw: string | null = null;
      try {
        raw = await kv.getItemAsync(phraseCheckKey(handle));
      } catch {
        raw = null;
      }
      // A write that happened meanwhile wins.
      const now = cache.get(handle);
      if (now) return now;
      const s = parse(raw);
      cache.set(handle, s);
      emit();
      return s;
    },
    /** Synchronous view after load() (null: not loaded yet). */
    peek: (handle: string): PhraseCheckState | null => cache.get(handle) ?? null,
    markChecked: (handle: string) =>
      write(handle, { checked: true, snoozeUntil: null, purchaseCardShown: true }),
    /** A new phrase (rotation): unchecked again, no snooze. */
    markUnchecked: (handle: string) => write(handle, { ...UNCHECKED }),
    snooze: async (handle: string, now = Date.now()) =>
      write(handle, snoozed(cache.get(handle) ?? { ...UNCHECKED }, now)),
    purchaseCardSeen: async (handle: string) =>
      write(handle, { ...(cache.get(handle) ?? { ...UNCHECKED }), purchaseCardShown: true }),
    /** Account deleted: forget its state. */
    forget: async (handle: string) => {
      cache.delete(handle);
      emit();
      await kv.deleteItemAsync(phraseCheckKey(handle)).catch(() => {});
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export type PhraseCheckStore = ReturnType<typeof createPhraseCheckStore>;

/** The "Check your recovery phrase" result, from a phrase sign-in attempt. */
export type PhraseCheckResult = 'ok' | 'wrong' | 'error';

/**
 * Proves the typed phrase for `handle` with the phrase sign-in endpoint (the only way to verify a
 * phrase we never store): 'ok' with the fresh session, 'wrong' on 401, else 'error' (network…).
 */
export async function verifyPhrase<S>(
  signin: () => Promise<S>,
): Promise<{ result: 'ok'; session: S } | { result: 'wrong' | 'error'; error: unknown }> {
  try {
    return { result: 'ok', session: await signin() };
  } catch (e) {
    const status = (e as { status?: number } | null)?.status;
    return { result: status === 401 ? 'wrong' : 'error', error: e };
  }
}
