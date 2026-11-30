/**
 * The Ghost session token in encrypted storage (expo-secure-store: AES key in the Android
 * Keystore, values in the app's private SharedPreferences; backups and device transfer are off,
 * plugins/with-ghost-hardening.js). The recovery phrase is NEVER stored anywhere.
 *
 * The backend is injected so the wrapper is unit-tested without native code.
 */
import { GHOST_TOKEN_PREFIX } from '@ghostbee/shared/ghost';

export interface SecureKV {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface StoredSession {
  token: string;
  expiresAt: string;
  handle: string;
}

export const SESSION_KEY = 'ghost.session.v1';
export const LOCALE_KEY = 'ghost.locale.v1';

function parse(raw: string | null, now: number): StoredSession | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof v.token !== 'string' ||
      !v.token.startsWith(GHOST_TOKEN_PREFIX) ||
      typeof v.expiresAt !== 'string' ||
      typeof v.handle !== 'string'
    )
      return null;
    const exp = Date.parse(v.expiresAt);
    if (!Number.isFinite(exp) || exp <= now) return null;
    return { token: v.token, expiresAt: v.expiresAt, handle: v.handle };
  } catch {
    return null;
  }
}

export function createSessionStore(kv: SecureKV, now: () => number = Date.now) {
  let cache: StoredSession | null | undefined;
  /**
   * Bumped by every save / clear: memory always follows the LAST call (the user's last intent),
   * whatever order the keystore finishes writes in; a load that started earlier never overwrites
   * it.
   */
  let gen = 0;
  /** Storage writes run one after another, in call order (the last call wins on disk too). */
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(op: () => Promise<T>): Promise<T> => {
    const run = chain.then(op, op);
    chain = run.catch(() => {});
    return run;
  };
  return {
    /** The stored session, or null (none, malformed or expired: then it is deleted). */
    async load(): Promise<StoredSession | null> {
      if (cache !== undefined) return cache;
      const g = gen;
      let raw: string | null = null;
      try {
        raw = await kv.getItemAsync(SESSION_KEY);
      } catch {
        // Keystore key lost (e.g. the lock screen was removed): treat as signed out.
        raw = null;
      }
      // A save / clear happened meanwhile: it is newer than what we read.
      if (g !== gen) return cache ?? null;
      const s = parse(raw, now());
      if (!s && raw) await kv.deleteItemAsync(SESSION_KEY).catch(() => {});
      if (g !== gen) return cache ?? null;
      cache = s;
      return s;
    },
    async save(s: StoredSession): Promise<void> {
      if (!s.token.startsWith(GHOST_TOKEN_PREFIX)) throw new Error('not a Ghost session token');
      // Exactly these three fields, whatever the caller passes.
      const v: StoredSession = { token: s.token, expiresAt: s.expiresAt, handle: s.handle };
      const before = cache;
      const g = ++gen;
      cache = v;
      try {
        await queue(() => kv.setItemAsync(SESSION_KEY, JSON.stringify(v)));
      } catch (e) {
        // Not stored: undo, unless a newer save / clear already replaced it.
        if (g === gen) cache = before;
        throw e;
      }
    },
    async clear(): Promise<void> {
      gen++;
      cache = null;
      // Delete now, and once more after any write still in flight (it may land after this one).
      void queue(() => kv.deleteItemAsync(SESSION_KEY)).catch(() => {});
      await kv.deleteItemAsync(SESSION_KEY).catch(() => {});
    },
    /** Synchronous view for request headers (after `load()`). */
    token(): string | null {
      const s = cache;
      if (!s) return null;
      return Date.parse(s.expiresAt) > now() ? s.token : null;
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
