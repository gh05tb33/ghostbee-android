/**
 * Contract conformance of the DEMO fake API (src/demo/fake-api.ts) against the real Ghost API:
 *
 * - every route the app calls exists in the shared contract (ghostRoutes) and in the demo;
 * - every demo response of a long scenario parses with the route's zod response schema AND
 *   equals its parsed form (no field missing, no extra field);
 * - every demo error uses the contract status of its code (ERROR_STATUS);
 * - the error reasons the app branches on are ones the API sends (apps/api/src/services/ghost);
 * - behaviour the demo copies from the API (refund request, rotate, checkout validation);
 * - the DEMO_SCENARIOS handles reach the states and errors the happy path never shows.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_STATUS, ErrorCode, ghostRoutes } from '@ghostbee/shared';
import {
  GHOST_HANDLE_RE,
  GHOST_MAX_PASSKEYS,
  GhostCreditResponse,
  GhostEvent,
  GhostEventKind,
  GhostOrder,
  GhostPlansResponse,
  GhostPowChallenge,
  GhostSessionToken,
  ghostPhraseProof,
  isReservedGhostHandle,
} from '@ghostbee/shared/ghost';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { solvePow } from '../src/crypto/ghost-proto';
import {
  createDemoGhostClient,
  DEMO_CREDIT_FULFIL_MS,
  DEMO_ESIM_TIMELINE,
  DEMO_SCENARIOS,
  DEMO_TIMELINE,
  DEMO_TOPUP_TIMELINE,
} from '../src/demo/fake-api';

const ROOT = join(__dirname, '../../..');
const SRC = join(__dirname, '../src');
const read = (p: string) => readFileSync(p, 'utf8');
function files(dir: string, re = /\.tsx?$/): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...files(join(dir, e.name), re));
    else if (re.test(e.name)) out.push(join(dir, e.name));
  }
  return out;
}

type Spec = { response: z.ZodType; body?: z.ZodType; query?: z.ZodType; params?: z.ZodType };
const appRoutes = ghostRoutes;
/** "passkey.registerOptions" → spec. */
const SPECS = new Map<string, Spec>();
for (const [k, v] of Object.entries(appRoutes)) {
  if ('response' in v) SPECS.set(k, v as Spec);
  else for (const [k2, v2] of Object.entries(v)) SPECS.set(`${k}.${k2}`, v2 as Spec);
}

/** Routes the app code calls (`api.x(` / `api.credit.get(`, also across a line break). */
const USED = new Set<string>();
for (const f of files(SRC).filter((f) => !f.includes('/demo/')))
  for (const m of read(f).matchAll(/\bapi\s*\.\s*([a-zA-Z]+(?:\s*\.\s*[a-zA-Z]+)?)\s*\(/g))
    USED.add(m[1]!.replace(/\s/g, ''));

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const OTHER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong';

function seeded(seed = 11) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ recording client */

let clock = Date.parse('2026-11-29T10:00:00Z');
let token: string | null = null;
const recorded = new Map<string, unknown[]>();
const sentBodies = new Map<string, unknown[]>();

function recordingClient() {
  const raw = createDemoGhostClient({
    getGhostToken: () => token,
    now: () => clock,
    latencyMs: 0,
    random: seeded(),
  }) as unknown as Record<string, unknown>;
  const wrap = (obj: Record<string, unknown>, prefix: string): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'function')
        out[k] = async (input?: { body?: unknown }) => {
          if (input?.body !== undefined)
            sentBodies.set(key, [...(sentBodies.get(key) ?? []), input.body]);
          const r = await (v as (i?: unknown) => Promise<unknown>)(input);
          recorded.set(key, [...(recorded.get(key) ?? []), r]);
          return r;
        };
      else out[k] = wrap(v as Record<string, unknown>, key);
    }
    return out;
  };
  // biome-ignore lint/suspicious/noExplicitAny: test wrapper over the typed client
  return wrap(raw, '') as any as ReturnType<typeof createDemoGhostClient>;
}

let api = recordingClient();

const solve = async (c: unknown) =>
  (await solvePow(GhostPowChallenge.parse(c), { yieldFn: async () => {} }))!;
const pow = async (action: 'signup' | 'signin') => solve(await api.pow({ query: { action } }));
const checkoutPow = async () => solve(await api.checkoutPow());
const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as { status: number; code: string; details?: Record<string, unknown> };
  }
  throw new Error('expected a failure');
};
/** An EXISTING demo account (phrase sign-in of an unknown handle: seeded history). */
async function signup(handle: string, phrase = PHRASE) {
  const s = GhostSessionToken.parse(
    await api.phraseSignin({
      body: {
        handle,
        phraseProof: await ghostPhraseProof(handle, phrase),
        pow: await pow('signin'),
      },
    }),
  );
  token = s.token;
  return s;
}

/** A brand-new signup (no history). */
async function freshSignup(handle: string, phrase = PHRASE) {
  const s = GhostSessionToken.parse(
    await api.signup({
      body: {
        handle,
        phraseProof: await ghostPhraseProof(handle, phrase),
        pow: await pow('signup'),
      },
    }),
  );
  token = s.token;
  return s;
}
const plansOf = async () => GhostPlansResponse.parse(await api.plans());
async function buy(
  destinationId: string,
  pick: { gb?: number; nonstopDays?: number },
  payWith: 'crypto' | 'credit',
  asset = 'btc-bitcoin',
) {
  const d = (await plansOf()).destinations.find((x) => x.id === destinationId)!;
  const plan =
    pick.nonstopDays !== undefined
      ? d.nonstop!.plans[0]!
      : d.plans.find((p) => p.dataMb === pick.gb! * 1024)!;
  return GhostOrder.parse(
    await api.checkout({
      body: {
        destinationId,
        planId: plan.id,
        ...(pick.nonstopDays !== undefined ? { days: pick.nonstopDays } : {}),
        payWith,
        ...(payWith === 'crypto' ? { asset: asset as 'btc-bitcoin' } : {}),
        pow: await checkoutPow(),
      },
    }),
  );
}
async function topup(amountCents: number) {
  return GhostOrder.parse(
    await api.credit.topup({ body: { amountCents, asset: 'usdt-tron', pow: await checkoutPow() } }),
  );
}

/** A long scenario that touches every route and every state the demo can show. */
async function scenario() {
  await api.plans();
  // A real signup first (empty account), then the long scenario on an existing account.
  await freshSignup('contract_new');
  if ((await api.orders()).items.length !== 0) throw new Error('a new signup has no orders');
  await signup('contract_owl');
  await api.session();
  await api.orders();
  await api.status();
  await api.credit.get();
  await api.events();

  // Passkey: add, sign in with it, remove.
  const reg = await api.passkey.registerOptions();
  await api.passkey.registerVerify({
    body: {
      challengeId: reg.challengeId,
      credential: {
        id: 'cred-contract-0123456789',
        rawId: 'cred-contract-0123456789',
        type: 'public-key',
        response: { clientDataJSON: 'eA', attestationObject: 'eA', transports: ['internal'] },
      },
    },
  });
  const opt = await api.passkey.signinOptions();
  const pk = await api.passkey.signinVerify({
    body: {
      challengeId: opt.challengeId,
      credential: {
        id: 'cred-contract-0123456789',
        rawId: 'cred-contract-0123456789',
        type: 'public-key',
        response: { clientDataJSON: 'eA', authenticatorData: 'eA', signature: 'eA' },
      },
    },
  });
  token = pk.token;
  await api.session();
  const info = await api.session();
  await api.passkey.remove({ params: { id: info.passkeys[0]!.id } });

  // A crypto order through every state, the eSIM through ready → installed → active.
  const t0 = clock;
  const o = await buy('c:es', { gb: 5 }, 'crypto');
  for (const at of [
    1,
    DEMO_TIMELINE.confirming + 1,
    DEMO_TIMELINE.paid,
    DEMO_TIMELINE.fulfilled,
    DEMO_TIMELINE.fulfilled + DEMO_ESIM_TIMELINE.installed,
    DEMO_TIMELINE.fulfilled + DEMO_ESIM_TIMELINE.active + 60_000,
  ]) {
    clock = t0 + at;
    await api.order({ params: { id: o.id } });
    await api.status();
    await api.orders();
    await api.events();
  }

  // Credit: top up (pending → credited), pay a data plan and a Nonstop plan from credit.
  const tp = await topup(10_000);
  await api.credit.get();
  for (const at of [DEMO_TOPUP_TIMELINE.confirming + 1, DEMO_TOPUP_TIMELINE.credited + 1]) {
    clock += at;
    await api.order({ params: { id: tp.id } });
    await api.credit.get();
  }
  const data = await buy('c:jp', { gb: 3 }, 'credit');
  const ns = await buy('c:es', { nonstopDays: 7 }, 'credit');
  clock += DEMO_CREDIT_FULFIL_MS + DEMO_ESIM_TIMELINE.active + 1000;
  await api.order({ params: { id: data.id } });
  await api.order({ params: { id: ns.id } });
  await api.credit.get();
  await api.events();
  await api.events({ query: { since: (await api.events()).items[0]!.id } });

  // Auto-renew (data) and auto-extend (Nonstop): on, off, paused for short credit.
  await api.autoRenew({ params: { id: data.id }, body: { on: true, mode: 'expiry' } });
  await api.autoRenew({ params: { id: data.id }, body: { on: false } });
  await api.autoExtend({ params: { id: ns.id }, body: { on: true, days: 7 } });
  await api.autoExtend({ params: { id: ns.id }, body: { on: false } });
  await api.autoExtend({ params: { id: ns.id }, body: { on: true, days: 30 } }).catch(() => {});
  await api.credit.refundRequest();
  await api.credit.get();
  await api.status();

  // A refund address on the seeded expired order (late payment).
  const expired = (await api.orders()).items.find((x) => x.state === 'expired')!;
  await api.refundAddress({
    params: { id: expired.id },
    body: { address: 'DEMO-TXyZrefundaddressforthedemo1' },
  });

  // Phrase: rotate, sign in again with the new one, sign out, sign out everywhere, delete.
  await api.rotatePhrase({
    body: {
      currentPhraseProof: await ghostPhraseProof('contract_owl', PHRASE),
      newPhraseProof: await ghostPhraseProof('contract_owl', OTHER),
    },
  });
  const s2 = await api.phraseSignin({
    body: {
      handle: 'contract_owl',
      phraseProof: await ghostPhraseProof('contract_owl', OTHER),
      pow: await pow('signin'),
    },
  });
  token = s2.token;
  await api.signOut();
  const s3 = await api.phraseSignin({
    body: {
      handle: 'contract_owl',
      phraseProof: await ghostPhraseProof('contract_owl', OTHER),
      pow: await pow('signin'),
    },
  });
  token = s3.token;
  await api.signOutAll();
  const s4 = await api.phraseSignin({
    body: {
      handle: 'contract_owl',
      phraseProof: await ghostPhraseProof('contract_owl', OTHER),
      pow: await pow('signin'),
    },
  });
  token = s4.token;
  await api.deleteAccount({ query: { forfeitCredit: true } });
}

beforeEach(() => {
  clock = Date.parse('2026-11-29T10:00:00Z');
  token = null;
  api = recordingClient();
});

describe('routes the app calls', () => {
  it('finds the API calls in the app code', () => {
    expect(USED.size).toBeGreaterThanOrEqual(20);
    expect(USED).toContain('status');
    expect(USED).toContain('credit.topup');
  });

  it('every one exists in the shared contract (ghostRoutes)', () => {
    for (const r of USED) expect(SPECS.has(r), r).toBe(true);
  });

  it('the demo implements every non-admin route of the contract (and nothing else)', () => {
    const demo = createDemoGhostClient({ latencyMs: 0 }) as unknown as Record<string, unknown>;
    const keys: string[] = [];
    for (const [k, v] of Object.entries(demo))
      if (typeof v === 'function') keys.push(k);
      else for (const k2 of Object.keys(v as object)) keys.push(`${k}.${k2}`);
    expect(keys.sort()).toEqual([...SPECS.keys()].sort());
  });
});

describe('demo responses against the route schemas', () => {
  it('covers every route the app uses (plus status and events)', async () => {
    await scenario();
    const missing = [...USED, 'status', 'events'].filter((r) => !recorded.has(r));
    expect(missing).toEqual([]);
  });

  it('every response parses and has exactly the contract fields (none missing, none extra)', async () => {
    await scenario();
    let n = 0;
    for (const [route, values] of recorded) {
      const spec = SPECS.get(route)!;
      for (const v of values) {
        n++;
        const r = spec.response.safeParse(v);
        expect(
          r.success,
          `${route}: ${r.success ? '' : JSON.stringify(r.error.issues.slice(0, 3))}`,
        ).toBe(true);
        // zod strips unknown keys: equality means the demo added nothing the API does not send.
        if (r.success) expect(r.data, route).toEqual(v);
      }
    }
    expect(n).toBeGreaterThan(60);
  });

  it('every request body the scenario sends is valid for the route', async () => {
    await scenario();
    for (const [route, bodies] of sentBodies) {
      const spec = SPECS.get(route)!;
      if (!spec.body) continue;
      for (const b of bodies) expect(spec.body.safeParse(b).success, route).toBe(true);
    }
  });

  it('shows every order state the demo can reach and every eSIM state the header uses', async () => {
    await scenario();
    const orders = (recorded.get('order') as z.infer<typeof GhostOrder>[]) ?? [];
    expect(new Set(orders.map((o) => o.state))).toEqual(
      new Set(['awaiting_payment', 'confirming', 'paid', 'fulfilled']),
    );
    const esims = new Set(
      (recorded.get('status') as { esim: { state: string } | null }[]).map((s) => s.esim?.state),
    );
    for (const s of ['depleted', 'ready', 'installed', 'active']) expect(esims, s).toContain(s);
    expect(orders.some((o) => o.autoExtend)).toBe(true);
    expect(orders.some((o) => o.autoRenew)).toBe(true);
    expect(orders.some((o) => o.credit?.credited)).toBe(true);
    expect(orders.some((o) => o.payWith === 'credit' && o.invoice === null)).toBe(true);
  });

  it('demo events use only contract kinds and come oldest first with a usable cursor', async () => {
    await scenario();
    const pages = recorded.get('events') as {
      items: { id: string; at: string; kind: string }[];
      cursor: string;
    }[];
    for (const p of pages) {
      for (const e of p.items) expect(GhostEventKind.options).toContain(e.kind);
      const at = p.items.map((e) => Date.parse(e.at));
      expect([...at].sort((a, b) => a - b)).toEqual(at);
      if (p.items.length) expect(p.cursor).toBe(p.items.at(-1)!.id);
    }
  });

  it('the credit limits in plans and in GET /ghost/credit agree', async () => {
    await signup('limits_owl');
    const p = await plansOf();
    const c = GhostCreditResponse.parse(await api.credit.get());
    const { refundWindowDays: _r, expires: _e, ...lim } = c.limits;
    expect(lim).toEqual(p.credit);
    expect(c.limits.presetsCents).toEqual(c.limits.topupAmountsCents);
  });
});

/* ------------------------------------------------------------------ errors */

const DEMO_SRC = read(join(SRC, 'demo/fake-api.ts'));
const DEMO_ERRORS = [
  ...DEMO_SRC.matchAll(
    /(?:\bfail|new DemoApiError)\(\s*(\d{3}),\s*'([a-z_]+)'(?:,\s*'([a-z_]+)')?/g,
  ),
].map((m) => ({ status: Number(m[1]), code: m[2]!, reason: m[3] }));

// The API's error reasons for the Ghost routes (exported from the private API sources).
const API_REASONS = new Set<string>(
  JSON.parse(read(join(__dirname, 'fixtures/api-reasons.json'))) as string[],
);

/** Error reasons the app branches on (not the local BIP39 check reasons). */
const LOCAL_REASONS = new Set(['checksum', 'length', 'unknown_word']);
const APP_REASONS = new Set<string>();
for (const f of files(SRC).filter((f) => !f.includes('/demo/')))
  for (const m of read(f).matchAll(/reason(?:Of\(\w+\))?\s*===\s*'([a-z_]+)'/g))
    if (!LOCAL_REASONS.has(m[1]!)) APP_REASONS.add(m[1]!);

describe('error codes and reasons', () => {
  it('finds the demo errors, the API reasons and the reasons the app checks', () => {
    expect(DEMO_ERRORS.length).toBeGreaterThan(30);
    expect(API_REASONS.size).toBeGreaterThan(30);
    expect(APP_REASONS).toContain('reauth_required');
    expect(APP_REASONS).toContain('handle_unavailable');
  });

  it('every demo error code is a contract ErrorCode', () => {
    for (const e of DEMO_ERRORS) expect(ErrorCode.options, e.code).toContain(e.code);
  });

  // captcha_failed / validation_failed 422, destination_unavailable / plan_unavailable /
  // crypto_unavailable 409, as ERROR_STATUS (status-based checks see the API's numbers).
  it('every demo error has the contract status of its code', () => {
    const wrong = DEMO_ERRORS.filter((e) => ERROR_STATUS[e.code as ErrorCode] !== e.status).map(
      (e) => `${e.code} ${e.status}≠${ERROR_STATUS[e.code as ErrorCode]}`,
    );
    expect([...new Set(wrong)]).toEqual([]);
  });

  it('every reason the demo sends is one the API sends', () => {
    const demoReasons = new Set<string>();
    for (const e of DEMO_ERRORS) if (e.reason) demoReasons.add(e.reason);
    for (const m of DEMO_SRC.matchAll(/reason: '([a-z_]+)'/g)) demoReasons.add(m[1]!);
    expect([...demoReasons].filter((r) => !API_REASONS.has(r))).toEqual([]);
    for (const r of ['same_phrase', 'phrase', 'passkey_limit', 'passkey_exists', 'refund_locked'])
      expect(demoReasons, r).toContain(r);
  });

  // The Ghost API never answers `request_open` (a second refund request returns the open one,
  // 201), so the app does not branch on it either.
  it('the app branches on no reason the Ghost API never sends', () => {
    expect([...APP_REASONS].filter((r) => !API_REASONS.has(r))).toEqual([]);
  });

  it('the app maps the codes the client itself produces (network_error, timeout)', () => {
    const errorsSrc = read(join(SRC, 'lib/errors.ts'));
    const client = read(join(ROOT, 'packages/api-client/src/errors.ts'));
    for (const c of ['network_error', 'timeout']) {
      expect(client).toContain(`'${c}'`);
      expect(errorsSrc).toContain(`'${c}'`);
    }
  });
});

describe('demo behaves like the API', () => {
  // API (services/ghost/credit.ts requestCreditRefund): an open request is returned as is.
  it('a second refund request returns the open request instead of 409', async () => {
    await signup('refund_owl');
    await topup(5000);
    clock += DEMO_TOPUP_TIMELINE.credited + 1;
    const first = await api.credit.refundRequest();
    const again = await api.credit.refundRequest();
    expect(again).toEqual(first);
  });

  // API (services/ghost/account.ts rotatePhrase): 422 validation_failed, reason same_phrase.
  it('rotating to the same phrase is 422 validation_failed (same_phrase)', async () => {
    await signup('same_owl');
    const p = await ghostPhraseProof('same_owl', PHRASE);
    const e = await errOf(api.rotatePhrase({ body: { currentPhraseProof: p, newPhraseProof: p } }));
    expect(e).toMatchObject({
      status: 422,
      code: 'validation_failed',
      details: { reason: 'same_phrase' },
    });
  });

  // API: 401 unauthorized with reason `phrase` (so a wrong phrase is not an expired session).
  it('a wrong current phrase on rotate is 401 with reason phrase', async () => {
    await signup('wrong_owl');
    const e = await errOf(
      api.rotatePhrase({
        body: {
          currentPhraseProof: await ghostPhraseProof('wrong_owl', OTHER),
          // Not the same proof twice: that is 422 same_phrase, which the API checks first.
          newPhraseProof: await ghostPhraseProof('wrong_owl', `${OTHER} x`),
        },
      }),
    );
    expect(e).toMatchObject({ status: 401, details: { reason: 'phrase' } });
  });

  // API (orders.ts ghostPlanFor): a Nonstop plan without `days` is 422 "Required for a Nonstop
  // plan", not `not_offered` (which makes the app show the allowed lengths).
  it('a Nonstop checkout without days is not reported as not_offered', async () => {
    await signup('nodays_owl');
    const d = (await plansOf()).destinations.find((x) => x.id === 'c:es')!;
    const e = await errOf(
      api.checkout({
        body: {
          destinationId: 'c:es',
          planId: d.nonstop!.plans[0]!.id,
          payWith: 'crypto',
          asset: 'btc-bitcoin',
          pow: await checkoutPow(),
        },
      }),
    );
    expect(e).toMatchObject({ status: 422, code: 'validation_failed' });
    expect(e.details?.['body.days']).toEqual(['Required for a Nonstop plan']);
  });

  // API: a data plan with `days` equal to its own length is accepted.
  it('a data plan checkout with its own days is accepted', async () => {
    await signup('days_owl');
    const d = (await plansOf()).destinations.find((x) => x.id === 'c:es')!;
    const plan = d.plans[0]!;
    GhostOrder.parse(
      await api.checkout({
        body: {
          destinationId: 'c:es',
          planId: plan.id,
          days: plan.days,
          payWith: 'crypto',
          asset: 'btc-bitcoin',
          pow: await checkoutPow(),
        },
      }),
    );
  });

  // API: payWith crypto without an asset is 422 validation_failed `body.asset`.
  it('a crypto checkout without an asset is validation_failed', async () => {
    await signup('noasset_owl');
    const d = (await plansOf()).destinations.find((x) => x.id === 'c:es')!;
    const e = await errOf(
      api.checkout({
        body: {
          destinationId: 'c:es',
          planId: d.plans[0]!.id,
          payWith: 'crypto',
          pow: await checkoutPow(),
        } as never,
      }),
    );
    expect(e.code).toBe('validation_failed');
  });

  it('a short credit checkout carries the details the app reads (409 insufficient_credit)', async () => {
    await signup('short_owl');
    const d = (await plansOf()).destinations.find((x) => x.id === 'c:es')!;
    const plan = d.plans[2]!;
    const e = await errOf(
      api.checkout({
        body: {
          destinationId: 'c:es',
          planId: plan.id,
          payWith: 'credit',
          pow: await checkoutPow(),
        },
      }),
    );
    expect(e).toMatchObject({
      status: 409,
      code: 'insufficient_credit',
      details: { reason: 'ghost_credit', shortCents: plan.prices.EUR, balanceCents: 0 },
    });
  });

  it('delete with credit left is 409 credit_balance with the balance, like the API', async () => {
    await signup('rich_owl');
    await topup(2500);
    clock += DEMO_TOPUP_TIMELINE.credited + 1;
    await api.credit.get();
    const e = await errOf(api.deleteAccount());
    expect(e).toMatchObject({
      status: 409,
      code: 'conflict',
      details: { reason: 'credit_balance', balanceCents: 2500 },
    });
  });
});

/* ------------------------------------------------------------------ demo scenarios */

describe('demo scenarios (special handles, README "Demo scenarios")', () => {
  it('every scenario handle is a valid, non-reserved handle', () => {
    for (const h of Object.keys(DEMO_SCENARIOS)) {
      expect(GHOST_HANDLE_RE.test(h), h).toBe(true);
      expect(isReservedGhostHandle(h), h).toBe(false);
    }
  });

  it.each([
    ['demo_underpaid', 'underpaid'],
    ['demo_held', 'held'],
    ['demo_canceled', 'canceled'],
    ['demo_refunded', 'refunded'],
    ['demo_failed', 'failed'],
  ] as const)('%s seeds an order in %s and new crypto orders end there', async (h, state) => {
    await signup(h);
    const seeded = (await api.orders()).items.find((o) => o.state === state);
    expect(seeded, state).toBeTruthy();
    const full = GhostOrder.parse(await api.order({ params: { id: seeded!.id } }));
    expect(full.state).toBe(state);
    if (state === 'refunded') expect(full.refund?.refundedAt).toBeTruthy();
    if (state === 'underpaid')
      expect(Number(full.invoice!.receivedAmount)).toBeLessThan(Number(full.invoice!.amount));
    const t0 = clock;
    const o = await buy('c:es', { gb: 5 }, 'crypto');
    clock = t0 + DEMO_TIMELINE.confirming + 1;
    expect((await api.order({ params: { id: o.id } })).state).toBe('confirming');
    clock = t0 + DEMO_TIMELINE.fulfilled + 1;
    const end = GhostOrder.parse(await api.order({ params: { id: o.id } }));
    expect(end.state).toBe(state);
    expect(end.esim).toBeNull();
  });

  it('a refunded order refuses a refund address (409 already_refunded)', async () => {
    await signup('demo_refunded');
    const o = (await api.orders()).items.find((x) => x.state === 'refunded')!;
    const e = await errOf(
      api.refundAddress({
        params: { id: o.id },
        body: { address: 'DEMO-TXyZrefundaddressforthedemo2' },
      }),
    );
    expect(e).toMatchObject({ status: 409, details: { reason: 'already_refunded' } });
  });

  it('demo_refund_locked: saving a refund address is 409 refund_locked', async () => {
    await signup('demo_refund_locked');
    const o = (await api.orders()).items.find((x) => x.state === 'expired')!;
    const e = await errOf(
      api.refundAddress({
        params: { id: o.id },
        body: { address: 'DEMO-TXyZrefundaddressforthedemo2' },
      }),
    );
    expect(e).toMatchObject({ status: 409, details: { reason: 'refund_locked' } });
  });

  it('a credit-paid order refuses a refund address (409 paid_from_credit)', async () => {
    await signup('demo_renewal');
    const o = (await api.orders()).items.find((x) => x.payWith === 'credit')!;
    const e = await errOf(
      api.refundAddress({
        params: { id: o.id },
        body: { address: 'DEMO-TXyZrefundaddressforthedemo2' },
      }),
    );
    expect(e).toMatchObject({ status: 409, details: { reason: 'paid_from_credit' } });
  });

  it('demo_passkeys_full: registerOptions is 409 passkey_limit', async () => {
    await signup('demo_passkeys_full');
    expect((await api.session()).passkeys).toHaveLength(GHOST_MAX_PASSKEYS);
    const e = await errOf(api.passkey.registerOptions());
    expect(e).toMatchObject({
      status: 409,
      code: 'conflict',
      details: { reason: 'passkey_limit' },
    });
  });

  it('demo_passkey_exists: registerVerify is 409 passkey_exists', async () => {
    await signup('demo_passkey_exists');
    const reg = await api.passkey.registerOptions();
    const e = await errOf(
      api.passkey.registerVerify({
        body: {
          challengeId: reg.challengeId,
          credential: {
            id: 'cred-exists-0123456789',
            rawId: 'cred-exists-0123456789',
            type: 'public-key',
            response: { clientDataJSON: 'eA', attestationObject: 'eA' },
          },
        },
      }),
    );
    expect(e).toMatchObject({ status: 409, details: { reason: 'passkey_exists' } });
  });

  it('demo_renewal: a renewal order with a non-null renewal and a renewed event', async () => {
    await signup('demo_renewal');
    const items = (await api.orders()).items;
    const fulls = await Promise.all(items.map((o) => api.order({ params: { id: o.id } })));
    const r = fulls.map((o) => GhostOrder.parse(o)).find((o) => o.renewal);
    expect(r?.renewal).toEqual({ ofOrderNumber: expect.any(String), delivery: 'same_esim' });
    expect((await api.events()).items.map((e) => e.kind)).toContain('renewed');
  });

  it('demo_events: every event kind, in contract shape, oldest first', async () => {
    await signup('demo_events');
    const page = await api.events();
    const kinds = new Set(page.items.map((e) => GhostEvent.parse(e).kind));
    expect([...kinds].sort()).toEqual([...GhostEventKind.options].sort());
    const at = page.items.map((e) => Date.parse(e.at));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('a live data plan reports data_80 and data_depleted as it is used', async () => {
    await signup('usage_owl');
    const t0 = clock;
    await buy('c:es', { gb: 1 }, 'crypto');
    clock = t0 + DEMO_TIMELINE.fulfilled + DEMO_ESIM_TIMELINE.active + (1024 / 2) * 1000 + 1000;
    const kinds = (await api.events()).items.map((e) => e.kind);
    expect(kinds).toContain('data_80');
    expect(kinds).toContain('data_depleted');
  });
});
