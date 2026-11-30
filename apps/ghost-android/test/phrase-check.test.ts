/**
 * Optional recovery phrase check (owner 2026-11-29): no forced 3-word confirmation, a reminder
 * until the phrase is proven (show / snooze 3 days / hide), a one-time card after the first
 * purchase, and the check itself through phrase sign-in (success / wrong phrase / error).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GHOST_TOKEN_PREFIX, GhostPowChallenge, ghostPhraseProof } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { solvePow } from '../src/crypto/ghost-proto';
import { createDemoGhostClient } from '../src/demo/fake-api';
import {
  createPhraseCheckStore,
  phraseCheckKey,
  purchaseCardVisible,
  reminderVisible,
  SNOOZE_MS,
  UNCHECKED,
  verifyPhrase,
} from '../src/lib/phrase-check';
import type { SecureKV } from '../src/lib/session-store';

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';
const T0 = Date.parse('2026-11-29T12:00:00Z');

function memKV() {
  const m = new Map<string, string>();
  const kv: SecureKV = {
    getItemAsync: async (k) => m.get(k) ?? null,
    setItemAsync: async (k, v) => void m.set(k, v),
    deleteItemAsync: async (k) => void m.delete(k),
  };
  return { m, kv };
}

describe('reminder rules', () => {
  it('shows while unchecked, hides for 3 days after Later, shows again after', async () => {
    const { kv } = memKV();
    const s = createPhraseCheckStore(kv);
    const st0 = await s.load('owl');
    expect(st0).toEqual(UNCHECKED);
    expect(reminderVisible(st0, T0)).toBe(true);
    await s.snooze('owl', T0);
    expect(reminderVisible(s.peek('owl')!, T0 + 1000)).toBe(false);
    expect(reminderVisible(s.peek('owl')!, T0 + SNOOZE_MS - 1)).toBe(false);
    expect(reminderVisible(s.peek('owl')!, T0 + SNOOZE_MS)).toBe(true);
  });

  it('checked hides the banner and the purchase card for good', async () => {
    const s = createPhraseCheckStore(memKV().kv);
    await s.load('owl');
    expect(purchaseCardVisible(s.peek('owl')!)).toBe(true);
    await s.markChecked('owl');
    expect(reminderVisible(s.peek('owl')!, T0)).toBe(false);
    expect(purchaseCardVisible(s.peek('owl')!)).toBe(false);
  });

  it('the purchase card shows once', async () => {
    const s = createPhraseCheckStore(memKV().kv);
    await s.load('owl');
    await s.purchaseCardSeen('owl');
    expect(purchaseCardVisible(s.peek('owl')!)).toBe(false);
    // The banner still reminds (not checked yet).
    expect(reminderVisible(s.peek('owl')!, T0)).toBe(true);
  });

  it('a rotation starts the new phrase unchecked (no snooze carried over)', async () => {
    const s = createPhraseCheckStore(memKV().kv);
    await s.markChecked('owl');
    await s.snooze('owl', T0);
    await s.markUnchecked('owl');
    expect(s.peek('owl')).toEqual(UNCHECKED);
    expect(reminderVisible(s.peek('owl')!, T0)).toBe(true);
  });

  it('is per handle, survives a restart, and never stores the phrase', async () => {
    const { m, kv } = memKV();
    const a = createPhraseCheckStore(kv);
    await a.markChecked('owl');
    await a.snooze('bat', T0);
    const b = createPhraseCheckStore(kv); // next app start
    expect((await b.load('owl')).checked).toBe(true);
    expect((await b.load('bat')).checked).toBe(false);
    expect([...m.keys()].sort()).toEqual([phraseCheckKey('bat'), phraseCheckKey('owl')].sort());
    for (const v of m.values()) {
      expect(v).not.toMatch(/abandon|zoo/);
      expect(Object.keys(JSON.parse(v)).sort()).toEqual([
        'checked',
        'purchaseCardShown',
        'snoozeUntil',
      ]);
    }
    await b.forget('owl');
    expect(m.has(phraseCheckKey('owl'))).toBe(false);
  });

  it('reads garbage or an unreadable keystore as unchecked', async () => {
    const { m, kv } = memKV();
    m.set(phraseCheckKey('owl'), '{not json');
    expect(await createPhraseCheckStore(kv).load('owl')).toEqual(UNCHECKED);
    const broken = createPhraseCheckStore({
      ...kv,
      getItemAsync: async () => {
        throw new Error('keystore');
      },
    });
    expect(await broken.load('owl')).toEqual(UNCHECKED);
  });

  it('keys are valid SecureStore keys', () => {
    expect(phraseCheckKey('Night_Owl-7')).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});

describe('signup without the forced confirmation', () => {
  it('the phrase screen continues to signup; the 3-word check is a secondary option', () => {
    const src = readFileSync(join(__dirname, '../src/screens/onboarding.tsx'), 'utf8');
    const screen = src.slice(
      src.indexOf('export function PhraseScreen'),
      src.indexOf('/* ---', src.indexOf('export function PhraseScreen')),
    );
    expect(screen).toMatch(
      /label=\{t\('phrase\.written'\)\}\s*onPress=\{\(\) => nav\.replace\(\{ name: 'signup', handle, words \}\)\}/,
    );
    expect(screen).toContain("label={t('phraseCheck.checkNow3')}");
    expect(screen).toContain("nav.replace({ name: 'signup', handle, words, checked: true })");
  });
});

describe('Check your recovery phrase (phrase sign-in)', () => {
  async function demo(handle: string) {
    let token: string | null = null;
    const api = createDemoGhostClient({ getGhostToken: () => token, latencyMs: 0 });
    const solve = async () =>
      (await solvePow(GhostPowChallenge.parse(await api.pow({ query: { action: 'signin' } })), {
        yieldFn: async () => {},
      }))!;
    const s = await api.signup({
      body: {
        handle,
        phraseProof: await ghostPhraseProof(handle, PHRASE),
        pow: (await solvePow(
          GhostPowChallenge.parse(await api.pow({ query: { action: 'signup' } })),
          {
            yieldFn: async () => {},
          },
        ))!,
      },
    });
    token = s.token;
    const check = async (phrase: string) =>
      verifyPhrase(async () =>
        api.phraseSignin({
          body: { handle, phraseProof: await ghostPhraseProof(handle, phrase), pow: await solve() },
        }),
      );
    return { api, check };
  }

  it('the right phrase: ok with a fresh session', async () => {
    const { check } = await demo('check_owl');
    const r = await check(PHRASE);
    expect(r.result).toBe('ok');
    if (r.result === 'ok') expect(r.session.token.startsWith(GHOST_TOKEN_PREFIX)).toBe(true);
  });

  it('a wrong phrase: "wrong" (401), not an error', async () => {
    const { check } = await demo('wrong_owl2');
    expect((await check(OTHER)).result).toBe('wrong');
  });

  it('a network failure is an error, not "wrong phrase"', async () => {
    const r = await verifyPhrase(async () => {
      throw Object.assign(new Error('offline'), { status: 0, code: 'network_error' });
    });
    expect(r.result).toBe('error');
  });
});
