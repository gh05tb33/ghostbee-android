/** DEMO mode's fake Ghost API: shapes (shared zod schemas) and the state transitions the screens show. */
import {
  GhostOk,
  GhostOrder,
  GhostOrdersResponse,
  GhostPasskey,
  GhostPasskeyCreationOptions,
  GhostPasskeyRequestOptions,
  GhostPhraseRotateResponse,
  GhostPlansResponse,
  GhostPowChallenge,
  GhostRevoked,
  GhostSessionInfo,
  GhostSessionToken,
  ghostPhraseProof,
} from '@ghostbee/shared/ghost';
import { beforeEach, describe, expect, it } from 'vitest';
import { solvePow } from '../src/crypto/ghost-proto';
import {
  createDemoGhostClient,
  DEMO_ADDRESS_PREFIX,
  DEMO_POW_MAX,
  DEMO_TIMELINE,
  demoAmount,
} from '../src/demo/fake-api';

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';

function seeded(seed = 7) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let clock = Date.parse('2026-11-29T10:00:00Z');
let token: string | null = null;
const make = () =>
  createDemoGhostClient({
    getGhostToken: () => token,
    now: () => clock,
    latencyMs: 0,
    random: seeded(),
  });
let api = make();

const solve = async (c: unknown) => {
  const ch = GhostPowChallenge.parse(c);
  const s = await solvePow(ch, { yieldFn: async () => {} });
  if (!s) throw new Error('unsolvable');
  return s;
};
const pow = async (action: 'signup' | 'signin') => solve(await api.pow({ query: { action } }));
const signup = async (handle: string, phrase = PHRASE) => {
  const s = await api.signup({
    body: { handle, phraseProof: await ghostPhraseProof(handle, phrase), pow: await pow('signup') },
  });
  token = GhostSessionToken.parse(s).token;
  return s;
};
const signin = async (handle: string, phrase = PHRASE) =>
  api.phraseSignin({
    body: { handle, phraseProof: await ghostPhraseProof(handle, phrase), pow: await pow('signin') },
  });
const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const x = e as { status: number; code: string; details?: { reason?: string } };
    return { status: x.status, code: x.code, reason: x.details?.reason };
  }
  throw new Error('expected a failure');
};

beforeEach(() => {
  clock = Date.parse('2026-11-29T10:00:00Z');
  token = null;
  api = make();
});

describe('demo plans', () => {
  it('is a valid GhostPlansResponse with the real plan shapes and .90 prices', async () => {
    const p = GhostPlansResponse.parse(await api.plans());
    expect(p.destinations.length).toBeGreaterThanOrEqual(12);
    const ids = p.destinations.map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining(['c:es', 'c:jp', 'c:us', 'r:eu', 'r:glb']));
    for (const d of p.destinations) {
      expect(d.kind).toBe(d.id.startsWith('r:') ? 'region' : 'country');
      for (const pl of d.plans) {
        expect(pl.prices.EUR % 100).toBe(90);
        expect(pl.prices.USD % 100).toBe(90);
      }
      expect(d.plans.map((x) => x.dataMb / 1024)).toEqual([1, 3, 5, 10, 20]);
    }
    const es = p.destinations.find((d) => d.id === 'c:es')!;
    expect(es.plans.map((x) => [x.dataMb / 1024, x.days])).toEqual([
      [1, 7],
      [3, 15],
      [5, 30],
      [10, 30],
      [20, 30],
    ]);
    expect(p.assets.map((a) => a.id)).toEqual(
      expect.arrayContaining(['btc-bitcoin', 'usdt-tron', 'ton-ton']),
    );
    expect(new Set(p.destinations.flatMap((d) => d.plans.map((x) => x.id))).size).toBe(
      p.destinations.length * 5,
    );
  });
});

describe('demo proof-of-work', () => {
  it('gives an easy, solvable challenge accepted once for its action', async () => {
    const c = GhostPowChallenge.parse(await api.pow({ query: { action: 'signup' } }));
    expect(c.maxnumber).toBe(DEMO_POW_MAX);
    const sol = await solve(c);
    const proof = await ghostPhraseProof('alice', PHRASE);
    await api.signup({ body: { handle: 'alice', phraseProof: proof, pow: sol } });
    expect(
      await errOf(api.signup({ body: { handle: 'bob', phraseProof: proof, pow: sol } })),
    ).toMatchObject({ code: 'captcha_failed' });
    // A signin solution does not work for signup.
    expect(
      await errOf(
        api.signup({ body: { handle: 'carol', phraseProof: proof, pow: await pow('signin') } }),
      ),
    ).toMatchObject({ code: 'captcha_failed' });
    expect(
      await errOf(
        api.signup({
          body: {
            handle: 'dave',
            phraseProof: proof,
            pow: { ...(await pow('signup')), number: DEMO_POW_MAX + 1 },
          },
        }),
      ),
    ).toMatchObject({ code: 'captcha_failed' });
  });
});

describe('demo accounts and sessions', () => {
  it('signs up (empty account), refuses a taken or reserved handle; existing accounts have history', async () => {
    const s = GhostSessionToken.parse(await signup('ghostfan'));
    expect(s.account.handle).toBe('ghostfan');
    const info = GhostSessionInfo.parse(await api.session());
    expect(info.session).toMatchObject({ method: 'signup', recent: true });
    expect(info.otherSessions).toBe(1);
    // A brand-new account has no orders and no eSIM (the header shows nothing, not "Depleted").
    expect(GhostOrdersResponse.parse(await api.orders()).items).toEqual([]);
    expect((await api.status()).esim).toBeNull();
    // An existing account (sign-in of a handle the demo doesn't know) has the seeded history.
    token = (await signin('oldtimer')).token;
    const list = GhostOrdersResponse.parse(await api.orders());
    expect(list.items.map((o) => o.state)).toEqual(['fulfilled', 'expired']);
    for (const o of list.items) GhostOrder.parse(await api.order({ params: { id: o.id } }));

    token = null;
    expect(await errOf(signup('ghostfan'))).toMatchObject({
      status: 409,
      reason: 'handle_unavailable',
    });
    expect(await errOf(signup('support'))).toMatchObject({ reason: 'handle_unavailable' });
    expect(await errOf(api.session())).toMatchObject({ status: 401 });
  });

  it('phrase sign-in: an unknown handle is accepted, a wrong phrase for a known one is not', async () => {
    GhostSessionToken.parse(await signin('newcomer'));
    expect(await errOf(signin('newcomer', OTHER))).toMatchObject({ status: 401 });
    const again = GhostSessionToken.parse(await signin('newcomer'));
    token = again.token;
    expect(GhostSessionInfo.parse(await api.session()).session.method).toBe('phrase');
  });

  it('needs a recent sign-in for delete and refund address, re-auth fixes it', async () => {
    token = (await signin('slowpoke')).token;
    clock += 11 * 60_000;
    expect(GhostSessionInfo.parse(await api.session()).session.recent).toBe(false);
    expect(await errOf(api.deleteAccount())).toMatchObject({
      status: 401,
      reason: 'reauth_required',
    });
    const expired = (await api.orders()).items.find((o) => o.state === 'expired')!;
    const body = { address: 'DEMO-TXyZrefundaddressforthedemo1' };
    expect(await errOf(api.refundAddress({ params: { id: expired.id }, body }))).toMatchObject({
      reason: 'reauth_required',
    });
    token = (await signin('slowpoke')).token;
    const saved = GhostOrder.parse(await api.refundAddress({ params: { id: expired.id }, body }));
    expect(saved.refund?.address).toBe(body.address);
    const fulfilled = (await api.orders()).items.find((o) => o.state === 'fulfilled')!;
    expect(await errOf(api.refundAddress({ params: { id: fulfilled.id }, body }))).toMatchObject({
      status: 409,
    });
    GhostOk.parse(await api.deleteAccount());
    expect(await errOf(api.session())).toMatchObject({ status: 401 });
  });

  it('signs out everywhere and survives a JS reload (token revival, not recent)', async () => {
    await signup('reloader');
    const kept = token;
    api = make(); // a reload: memory is gone, the stored token is not
    token = kept;
    const info = GhostSessionInfo.parse(await api.session());
    expect(info.account.handle).toBe('reloader');
    expect(info.session.recent).toBe(false);
    expect((await api.orders()).items).toHaveLength(2);
    const r = GhostRevoked.parse(await api.signOutAll());
    expect(r.revoked).toBeGreaterThanOrEqual(2);
    expect(await errOf(api.session())).toMatchObject({ status: 401 });
  });

  it('rotates the phrase: checks the current one, revokes other sessions and passkeys', async () => {
    await signup('rotator');
    const opts = GhostPasskeyCreationOptions.parse(await api.passkey.registerOptions());
    GhostPasskey.parse(
      await api.passkey.registerVerify({
        body: {
          challengeId: opts.challengeId,
          credential: {
            id: 'demo-cred-1',
            rawId: 'demo-cred-1',
            type: 'public-key',
            response: { clientDataJSON: 'eA', attestationObject: 'eA' },
          },
        },
      }),
    );
    // A wrong current phrase (and a new one that differs from it: the same twice is 422
    // same_phrase, checked first like the API).
    const wrong = await errOf(
      api.rotatePhrase({
        body: {
          currentPhraseProof: await ghostPhraseProof('rotator', OTHER),
          newPhraseProof: await ghostPhraseProof('rotator', `${OTHER} x`),
        },
      }),
    );
    expect(wrong).toMatchObject({ status: 401, reason: 'phrase' });
    const r = GhostPhraseRotateResponse.parse(
      await api.rotatePhrase({
        body: {
          currentPhraseProof: await ghostPhraseProof('rotator', PHRASE),
          newPhraseProof: await ghostPhraseProof('rotator', OTHER),
        },
      }),
    );
    expect(r).toEqual({ ok: true, revokedSessions: 1, removedPasskeys: 1 });
    expect(GhostSessionInfo.parse(await api.session()).passkeys).toEqual([]);
    expect(await errOf(signin('rotator', PHRASE))).toMatchObject({ status: 401 });
    GhostSessionToken.parse(await signin('rotator', OTHER));
  });
});

describe('demo passkeys', () => {
  it('registers, lists, signs in and removes a passkey', async () => {
    await signup('keyholder');
    const opts = GhostPasskeyCreationOptions.parse(await api.passkey.registerOptions());
    expect(opts.publicKey.rp.id).toBe('ghostbee.io');
    const p = GhostPasskey.parse(
      await api.passkey.registerVerify({
        body: {
          challengeId: opts.challengeId,
          credential: {
            id: 'demo-cred-2',
            rawId: 'demo-cred-2',
            type: 'public-key',
            response: { clientDataJSON: 'eA', attestationObject: 'eA', transports: ['internal'] },
          },
        },
      }),
    );
    expect(GhostSessionInfo.parse(await api.session()).passkeys.map((x) => x.id)).toEqual([p.id]);
    const req = GhostPasskeyRequestOptions.parse(await api.passkey.signinOptions());
    const s = GhostSessionToken.parse(
      await api.passkey.signinVerify({
        body: {
          challengeId: req.challengeId,
          credential: {
            id: 'demo-cred-2',
            rawId: 'demo-cred-2',
            type: 'public-key',
            response: { clientDataJSON: 'eA', authenticatorData: 'eA', signature: 'eA' },
          },
        },
      }),
    );
    token = s.token;
    const info = GhostSessionInfo.parse(await api.session());
    expect(info.session.method).toBe('passkey');
    expect(info.passkeys[0]!.lastUsedOn).toBe('2026-11-29');
    GhostOk.parse(await api.passkey.remove({ params: { id: p.id } }));
    expect(GhostSessionInfo.parse(await api.session()).passkeys).toEqual([]);
    // Adding needs a recent sign-in.
    clock += 11 * 60_000;
    expect(await errOf(api.passkey.registerOptions())).toMatchObject({
      reason: 'reauth_required',
    });
  });
});

describe('demo checkout and order timeline', () => {
  const checkout = async (destinationId: string, gb: number, asset: string) => {
    const plans = GhostPlansResponse.parse(await api.plans());
    const plan = plans.destinations
      .find((d) => d.id === destinationId)!
      .plans.find((p) => p.dataMb === gb * 1024)!;
    const sol = await solve(await api.checkoutPow());
    return api.checkout({
      body: { destinationId, planId: plan.id, asset: asset as 'btc-bitcoin', pow: sol },
    });
  };

  it('advances awaiting_payment → confirming → paid → fulfilled by the clock', async () => {
    await signup('traveller');
    const start = clock;
    const o = GhostOrder.parse(await checkout('c:es', 5, 'btc-bitcoin'));
    expect(o.state).toBe('awaiting_payment');
    expect(o.totalCents).toBe(1290);
    expect(o.invoice!.address.startsWith(DEMO_ADDRESS_PREFIX)).toBe(true);
    expect(o.invoice!.paymentUri).toContain(DEMO_ADDRESS_PREFIX);
    expect(o.invoice!.amount).toBe(demoAmount(1290, 'btc-bitcoin').amount);
    expect(o.invoice!.explorerUrl).toBeNull();
    expect(o.number).toMatch(/^DEMO-\d+$/);
    expect(o.esim).toBeNull();

    const at = async (ms: number) => {
      clock = start + ms;
      return GhostOrder.parse(await api.order({ params: { id: o.id } }));
    };
    expect((await at(DEMO_TIMELINE.confirming - 1)).state).toBe('awaiting_payment');
    const c = await at(DEMO_TIMELINE.confirming + 1000);
    expect(c.state).toBe('confirming');
    expect(c.invoice!.receivedAmount).toBe(c.invoice!.amount);
    expect(c.invoice!.confirmations).toBeLessThan(c.invoice!.confirmationsRequired);
    const p = await at(DEMO_TIMELINE.paid);
    expect(p.state).toBe('paid');
    expect(p.invoice!.status).toBe('paid');
    const f = await at(DEMO_TIMELINE.fulfilled);
    expect(f.state).toBe('fulfilled');
    expect(f.esim!.activationCode).toMatch(/^LPA:1\$rsp\.roambee\.io\$DEMO-[A-Z0-9]{4}$/);
    expect(f.esim!.iccid).toMatch(/^8999\d{16}$/);
    expect(f.esim).toMatchObject({ dataTotalMb: 5120, dataUsedMb: 0, dataLeftMb: 5120 });

    const list = GhostOrdersResponse.parse(await api.orders());
    expect(list.items.map((x) => x.state)).toEqual(['fulfilled']);
    expect(list.items[0]!.id).toBe(o.id);
  });

  it('TON has a memo; caps open orders; refuses an asset below its minimum', async () => {
    await signup('tonfan');
    const t = GhostOrder.parse(await checkout('r:eu', 3, 'ton-ton'));
    expect(t.invoice!.memo).toMatch(/^DEMO[A-Z0-9]{6}$/);
    expect(t.invoice!.paymentUri).toMatch(/^ton:\/\/transfer\/DEMO-/);
    await checkout('c:jp', 1, 'usdt-tron');
    await checkout('c:us', 1, 'trx-tron');
    expect(await errOf(checkout('c:fr', 1, 'btc-bitcoin'))).toMatchObject({
      status: 409,
      reason: 'too_many_open_orders',
    });
    clock += DEMO_TIMELINE.confirming;
    expect(await errOf(checkout('c:de', 1, 'usdc-ethereum'))).toMatchObject({
      code: 'crypto_unavailable',
      reason: 'below_minimum',
    });
    GhostOrder.parse(await checkout('c:de', 20, 'usdc-ethereum'));
  });

  it('checkout pow is bound to the account and refused signed out', async () => {
    await signup('alpha');
    const sol = await solve(await api.checkoutPow());
    token = null;
    expect(await errOf(api.checkoutPow())).toMatchObject({ status: 401 });
    await signup('bravo');
    const plans = await api.plans();
    const d = plans.destinations[0]!;
    expect(
      await errOf(
        api.checkout({
          body: { destinationId: d.id, planId: d.plans[0]!.id, asset: 'btc-bitcoin', pow: sol },
        }),
      ),
    ).toMatchObject({ code: 'captcha_failed' });
  });
});
