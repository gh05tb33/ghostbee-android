// @vitest-environment happy-dom
/**
 * The session token wrapper (lib/session-store.ts) under hostile storage: corrupted and odd JSON,
 * a failing keystore, out-of-order async writes, sign-out racing a save; and the SessionProvider
 * (state/session.tsx) sign-in / sign-out against an in-memory store.
 */
import { GHOST_TOKEN_PREFIX } from '@ghostbee/shared/ghost';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  createSessionStore,
  LOCALE_KEY,
  SESSION_KEY,
  type SecureKV,
  type StoredSession,
} from '../src/lib/session-store';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const good: StoredSession = {
  token: `${GHOST_TOKEN_PREFIX}abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`,
  expiresAt: '2026-12-29T12:00:00.000Z',
  handle: 'night_owl',
};

/** In-memory KV; writes land when called, promises resolve after `delay(op)` ms (fake timers). */
function kv(
  init: Record<string, string> = {},
  delay: (op: string, v?: string) => number = () => 0,
) {
  const m = new Map(Object.entries(init));
  const later = <T>(ms: number, fn: () => T) =>
    ms ? new Promise<T>((r) => setTimeout(() => r(fn()), ms)) : Promise.resolve(fn());
  const store: SecureKV = {
    getItemAsync: (k) => later(delay('get'), () => m.get(k) ?? null),
    setItemAsync: (k, v) => {
      m.set(k, v);
      return later(delay('set', v), () => undefined);
    },
    deleteItemAsync: (k) => {
      m.delete(k);
      return later(delay('del'), () => undefined);
    },
  };
  return { store, m };
}

describe('corrupted or odd stored values', () => {
  const RAW = [
    'null',
    'true',
    '42',
    '"ghost_abc"',
    '[]',
    '{}',
    '{"token":null}',
    JSON.stringify({ ...good, token: 123 }),
    JSON.stringify({ ...good, token: `GHOST_${good.token.slice(6)}` }),
    JSON.stringify({ ...good, token: `Bearer ${good.token}` }),
    JSON.stringify({ ...good, expiresAt: 'tomorrow' }),
    JSON.stringify({ ...good, expiresAt: 1798545600000 }),
    JSON.stringify({ ...good, expiresAt: '2026-11-29T12:00:00.000Z' }), // exactly now
    JSON.stringify({ ...good, handle: null }),
    JSON.stringify({ token: good.token, expiresAt: good.expiresAt }),
    `${JSON.stringify(good)}garbage`,
    JSON.stringify(good).slice(0, -1),
    '\u0000\u0001',
    '',
  ];

  it.each(RAW)('%j → signed out, entry removed', async (raw) => {
    const { store, m } = kv({ [SESSION_KEY]: raw, [LOCALE_KEY]: 'de' });
    const s = createSessionStore(store, () => NOW);
    expect(await s.load()).toBeNull();
    expect(s.token()).toBeNull();
    if (raw) expect(m.has(SESSION_KEY)).toBe(false);
    // The language choice is a separate key and survives.
    expect(m.get(LOCALE_KEY)).toBe('de');
  });

  it('keeps a valid entry and drops unknown extra fields on load', async () => {
    const { store } = kv({ [SESSION_KEY]: JSON.stringify({ ...good, phrase: 'x', v: 2 }) });
    expect(await createSessionStore(store, () => NOW).load()).toEqual(good);
  });

  it('a delete that fails while dropping a bad entry is not an error', async () => {
    const store: SecureKV = {
      getItemAsync: async () => '{broken',
      setItemAsync: async () => {},
      deleteItemAsync: async () => {
        throw new Error('keystore');
      },
    };
    await expect(createSessionStore(store, () => NOW).load()).resolves.toBeNull();
  });

  it('a failed save keeps the old token and rejects (the caller sees the error)', async () => {
    let fail = false;
    const { store, m } = kv();
    const flaky: SecureKV = {
      ...store,
      setItemAsync: async (k, v) => {
        if (fail) throw new Error('keystore locked');
        return store.setItemAsync(k, v);
      },
    };
    const s = createSessionStore(flaky, () => NOW);
    await s.save(good);
    fail = true;
    await expect(s.save({ ...good, token: `${GHOST_TOKEN_PREFIX}new` })).rejects.toThrow();
    expect(s.token()).toBe(good.token);
    expect(JSON.parse(m.get(SESSION_KEY)!).token).toBe(good.token);
  });

  it('clear() works even when the keystore delete throws', async () => {
    const s = createSessionStore(
      {
        getItemAsync: async () => JSON.stringify(good),
        setItemAsync: async () => {},
        deleteItemAsync: async () => {
          throw new Error('gone');
        },
      },
      () => NOW,
    );
    expect(await s.load()).toEqual(good);
    await s.clear();
    expect(s.token()).toBeNull();
    expect(await s.load()).toBeNull();
  });

  it('token() is synchronous and null before load()', () => {
    const { store } = kv({ [SESSION_KEY]: JSON.stringify(good) });
    expect(createSessionStore(store, () => NOW).token()).toBeNull();
  });
});

describe('concurrent writes', () => {
  const A = { ...good, token: `${GHOST_TOKEN_PREFIX}AAAA` };
  const B = { ...good, token: `${GHOST_TOKEN_PREFIX}BBBB` };

  it('two saves resolving in call order: memory and storage agree on the last one', async () => {
    const { store, m } = kv();
    const s = createSessionStore(store, () => NOW);
    await Promise.all([s.save(A), s.save(B)]);
    expect(s.token()).toBe(B.token);
    expect(JSON.parse(m.get(SESSION_KEY)!).token).toBe(B.token);
  });

  it('two loads at once read the storage at most twice and agree', async () => {
    const { store } = kv({ [SESSION_KEY]: JSON.stringify(good) });
    const spy = vi.spyOn(store, 'getItemAsync');
    const s = createSessionStore(store, () => NOW);
    const [x, y] = await Promise.all([s.load(), s.load()]);
    expect(x).toEqual(good);
    expect(y).toEqual(good);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    await s.load();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  // Writes are serialized and memory follows the last call: an earlier write resolving after a
  // later one can't leave memory on A while the storage holds B.
  it('out-of-order write completion still leaves memory and storage on the same token', async () => {
    vi.useFakeTimers();
    try {
      const { store, m } = kv({}, (op, v) => (op === 'set' && v?.includes('AAAA') ? 20 : 5));
      const s = createSessionStore(store, () => NOW);
      const p = Promise.all([s.save(A), s.save(B)]);
      await vi.advanceTimersByTimeAsync(50);
      await p;
      expect(s.token()).toBe(JSON.parse(m.get(SESSION_KEY)!).token);
    } finally {
      vi.useRealTimers();
    }
  });

  // Sign-out while a sign-in's write is still pending: clear() wins in memory and on disk (a
  // second delete runs after the pending write).
  it('sign-out during a pending save leaves no token behind', async () => {
    vi.useFakeTimers();
    try {
      const { store, m } = kv({}, (op) => (op === 'set' ? 20 : 0));
      const s = createSessionStore(store, () => NOW);
      const saving = s.save(A);
      await s.clear();
      await vi.advanceTimersByTimeAsync(50);
      await saving;
      expect(m.has(SESSION_KEY)).toBe(false);
      expect(s.token()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

/* ------------------------------------------------------------------ SessionProvider */

const mem = vi.hoisted(() => ({ m: new Map<string, string>() }));
vi.mock('../src/platform/storage', async () => {
  const { createSessionStore: make } = await import('../src/lib/session-store');
  return {
    sessionStore: make({
      getItemAsync: async (k) => mem.m.get(k) ?? null,
      setItemAsync: async (k, v) => void mem.m.set(k, v),
      deleteItemAsync: async (k) => void mem.m.delete(k),
    }),
  };
});
vi.mock('../src/platform/api', () => ({ api: {} }));

const { SessionProvider, useSession } = await import('../src/state/session');
const { sessionStore } = await import('../src/platform/storage');
let seen: ReturnType<typeof useSession> | null = null;
function Probe() {
  seen = useSession();
  return null;
}
async function mountProvider() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  await act(async () =>
    root.render(createElement(SessionProvider, { initial: null } as never, createElement(Probe))),
  );
  return { v: () => seen!, unmount: () => act(async () => root.unmount()) };
}

describe('SessionProvider sign-in / sign-out', () => {
  it('stores exactly the token, expiry and handle, and sign-out clears memory and storage', async () => {
    mem.m.clear();
    mem.m.set(LOCALE_KEY, 'ar');
    const { v, unmount } = await mountProvider();
    expect(v().session).toBeNull();
    await act(async () =>
      v().signedIn({
        token: good.token,
        expiresAt: good.expiresAt,
        account: { handle: good.handle, createdOn: '2026-11-29' },
      }),
    );
    expect(v().session).toEqual(good);
    expect(JSON.parse(mem.m.get(SESSION_KEY)!)).toEqual(good);
    expect(sessionStore.token()).toBe(good.token);

    await act(async () => v().forget());
    expect(v().session).toBeNull();
    expect(mem.m.has(SESSION_KEY)).toBe(false);
    expect(sessionStore.token()).toBeNull();
    expect(await sessionStore.load()).toBeNull();
    // Only the session goes; the language choice stays.
    expect([...mem.m.keys()]).toEqual([LOCALE_KEY]);
    await unmount();
  });

  it('refuses a non-Ghost token from a sign-in answer (nothing stored)', async () => {
    mem.m.clear();
    const { v, unmount } = await mountProvider();
    await act(async () => {
      await expect(
        v().signedIn({
          token: 'eyJhbGciOiJFUzI1NiJ9.supabase',
          expiresAt: good.expiresAt,
          account: { handle: 'x', createdOn: '2026-11-29' },
        }),
      ).rejects.toThrow();
    });
    expect(v().session).toBeNull();
    expect(mem.m.size).toBe(0);
    await unmount();
  });
});
