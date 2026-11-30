import { describe, expect, it } from 'vitest';
import { createSessionStore, SESSION_KEY, type SecureKV } from '../src/lib/session-store';

function memoryKV(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  const log: string[] = [];
  const kv: SecureKV = {
    getItemAsync: async (k) => {
      log.push(`get ${k}`);
      return m.get(k) ?? null;
    },
    setItemAsync: async (k, v) => {
      log.push(`set ${k}`);
      m.set(k, v);
    },
    deleteItemAsync: async (k) => {
      log.push(`del ${k}`);
      m.delete(k);
    },
  };
  return { kv, m, log };
}
const NOW = Date.parse('2026-11-29T12:00:00Z');
const good = { token: 'ghost_abc', expiresAt: '2026-12-29T12:00:00Z', handle: 'owl' };

describe('session store', () => {
  it('saves, loads (cached) and clears the session', async () => {
    const { kv, m, log } = memoryKV();
    const s = createSessionStore(kv, () => NOW);
    expect(await s.load()).toBeNull();
    await s.save(good);
    expect(JSON.parse(m.get(SESSION_KEY)!)).toEqual(good);
    expect(s.token()).toBe('ghost_abc');
    expect(await s.load()).toEqual(good);
    expect(log.filter((l) => l.startsWith('get'))).toHaveLength(1);
    await s.clear();
    expect(m.has(SESSION_KEY)).toBe(false);
    expect(s.token()).toBeNull();
  });

  it('refuses anything that is not a Ghost token', async () => {
    const s = createSessionStore(memoryKV().kv, () => NOW);
    await expect(s.save({ ...good, token: 'eyJhbGciOi.supabase' })).rejects.toThrow();
  });

  it('drops expired or malformed entries from storage', async () => {
    for (const raw of [
      JSON.stringify({ ...good, expiresAt: '2026-11-29T11:59:59Z' }),
      JSON.stringify({ ...good, token: 'other' }),
      '{not json',
      JSON.stringify({ token: 'ghost_x' }),
    ]) {
      const { kv, m } = memoryKV({ [SESSION_KEY]: raw });
      expect(await createSessionStore(kv, () => NOW).load()).toBeNull();
      expect(m.has(SESSION_KEY)).toBe(false);
    }
  });

  it('treats an unreadable keystore as signed out', async () => {
    const kv: SecureKV = {
      getItemAsync: async () => {
        throw new Error('KeyPermanentlyInvalidatedException');
      },
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    };
    expect(await createSessionStore(kv, () => NOW).load()).toBeNull();
  });

  it('stops handing out the token once it expires', async () => {
    let now = NOW;
    const s = createSessionStore(memoryKV().kv, () => now);
    await s.save(good);
    now = Date.parse(good.expiresAt) + 1;
    expect(s.token()).toBeNull();
  });

  it('stores only token, expiry and handle (never a phrase)', async () => {
    const { kv, m } = memoryKV();
    const s = createSessionStore(kv, () => NOW);
    await s.save({ ...good, phrase: 'abandon …' } as never);
    expect(Object.keys(JSON.parse(m.get(SESSION_KEY)!)).sort()).toEqual([
      'expiresAt',
      'handle',
      'token',
    ]);
  });
});
