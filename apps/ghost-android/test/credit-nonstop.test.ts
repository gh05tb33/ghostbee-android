/**
 * Credit, Nonstop, auto-extend, the header status and the green "online" accent: the pure view
 * logic (lib/*) and the DEMO API flows the screens use.
 */
import {
  type GhostAutoExtend,
  GhostCreditResponse,
  GhostOrder,
  GhostPlansResponse,
  GhostPowChallenge,
  GhostSessionToken,
  GhostStatusResponse,
  ghostPhraseProof,
} from '@ghostbee/shared/ghost';
import { beforeEach, describe, expect, it } from 'vitest';
import { solvePow } from '../src/crypto/ghost-proto';
import {
  createDemoGhostClient,
  DEMO_CREDIT_FULFIL_MS,
  DEMO_ESIM_TIMELINE,
  DEMO_TOPUP_TIMELINE,
} from '../src/demo/fake-api';
import { autoExtendView, LEAD_MS } from '../src/lib/auto-extend';
import { breakAfterDollar, codeFit, longestSegment } from '../src/lib/code-fit';
import {
  creditLimits,
  DEFAULT_CREDIT_LIMITS,
  headroom,
  insufficientCredit,
  parseEuros,
  shortBy,
  suggestTopup,
  topupProblem,
} from '../src/lib/credit';
import { createAppI18n } from '../src/lib/i18n-core';
import {
  defaultNonstopDays,
  fairUseText,
  nonstopDays,
  nonstopFromPerDay,
  nonstopPlanFor,
  notOfferedDays,
  speedText,
} from '../src/lib/nonstop';
import { planText } from '../src/lib/plan-label';
import { accentFor, type StatusEsim, statusLine } from '../src/lib/status';
import { ACCENTS } from '../src/ui/theme';

const t = createAppI18n('en').t;
const L = DEFAULT_CREDIT_LIMITS;

describe('credit', () => {
  it('suggests the smallest preset that covers the shortfall, else the exact whole euros', () => {
    expect(suggestTopup(1, L)).toBe(2500);
    expect(suggestTopup(2500, L)).toBe(2500);
    expect(suggestTopup(2501, L)).toBe(5000);
    expect(suggestTopup(12_000, L)).toBe(25_000);
    expect(suggestTopup(0, L)).toBeNull();
    // Above every preset: the shortfall rounded up to whole euros, at most the maximum.
    const few = creditLimits({ minTopupCents: 2500, maxTopupCents: 200_000, presetsCents: [2500] });
    expect(suggestTopup(3333, few)).toBe(3400);
    expect(suggestTopup(1000, creditLimits({ presetsCents: [], minTopupCents: 2500 }))).toBe(2500);
    expect(suggestTopup(900_000, L)).toBe(200_000);
    // Older responses: a plain list of amounts.
    expect(suggestTopup(1200, [1000, 2500])).toBe(2500);
  });

  it('reads the limits (new fields or the old topupAmountsCents alias)', () => {
    expect(
      creditLimits({
        minTopupCents: 2500,
        maxTopupCents: 200_000,
        presetsCents: [5000, 2500],
        maxBalanceCents: 250_000,
      }),
    ).toEqual({
      minTopupCents: 2500,
      maxTopupCents: 200_000,
      presetsCents: [2500, 5000],
      maxBalanceCents: 250_000,
    });
    expect(creditLimits({ topupAmountsCents: [1000, 10000], maxBalanceCents: 50_000 })).toEqual({
      minTopupCents: 1000,
      maxTopupCents: 10000,
      presetsCents: [1000, 10000],
      maxBalanceCents: 50_000,
    });
    expect(creditLimits(undefined)).toEqual(L);
  });

  it('validates a top-up: whole euros, €25 to €2,000, within the balance headroom', () => {
    expect(headroom(L, 200_000, 30_000)).toBe(20_000);
    expect(headroom(L, 260_000, 0)).toBe(0);
    expect(topupProblem(2500, L, 0, 0)).toBeNull();
    expect(topupProblem(200_000, L, 0, 0)).toBeNull();
    expect(topupProblem(2499, L, 0, 0)).toBe('whole');
    expect(topupProblem(2400, L, 0, 0)).toBe('min');
    expect(topupProblem(200_100, L, 0, 0)).toBe('max');
    expect(topupProblem(25_000, L, 200_000, 30_000)).toBe('headroom');
    expect(parseEuros('')).toBeNull();
    expect(parseEuros(' 40 ')).toBe(4000);
    expect(parseEuros('12.5')).toBeNaN();
    expect(shortBy(1290, 1000)).toBe(290);
    expect(shortBy(1290, 2000)).toBe(0);
    expect(
      insufficientCredit({
        status: 409,
        code: 'insufficient_credit',
        details: { reason: 'ghost_credit', shortCents: 290, balanceCents: 1000 },
      }),
    ).toEqual({ shortCents: 290, balanceCents: 1000 });
    expect(insufficientCredit({ status: 409, code: 'conflict' })).toBeNull();
  });
});

const NS = {
  dailyMb: 2048,
  throttleKbps: 1000,
  plans: [7, 1, 3].map((days) => ({
    id: `p${days}`,
    kind: 'daily' as const,
    days,
    dailyMb: 2048,
    throttleKbps: 1000,
    dataMb: 2048 * days,
    prices: { EUR: days * 200 + 90, USD: days * 200 + 90 },
    perDayPrices: { EUR: 200 + Math.round(90 / days), USD: 0 },
  })),
};

describe('Nonstop', () => {
  it('offers only the lengths on sale and maps 422 not_offered to the allowed days', () => {
    expect(nonstopDays(NS)).toEqual([1, 3, 7]);
    expect(defaultNonstopDays(NS)).toBe(7);
    expect(defaultNonstopDays({ plans: NS.plans.filter((p) => p.days !== 7) })).toBe(1);
    expect(nonstopPlanFor(NS, 3)?.id).toBe('p3');
    expect(nonstopPlanFor(NS, 5)).toBeNull();
    expect(nonstopFromPerDay(NS)).toBe(213);
    expect(
      notOfferedDays({
        status: 422,
        code: 'validation_failed',
        details: { 'body.days': ['not_offered'], allowedDays: [1, 3, 7] },
      }),
    ).toEqual([1, 3, 7]);
    expect(notOfferedDays({ status: 422, code: 'validation_failed', details: {} })).toBeNull();
    expect(notOfferedDays({ status: 409, code: 'conflict' })).toBeNull();
  });

  it('writes the fair-use line from the API numbers, localised', () => {
    expect(fairUseText(NS, 'en', t)).toBe(
      '2 GB a day at full speed, then up to 1 Mbps for the rest of the day.',
    );
    expect(speedText(512, 'en', t)).toBe('512 kbps');
    expect(fairUseText({ dailyMb: 3072, throttleKbps: 1000 }, 'de', createAppI18n('de').t)).toBe(
      '3 GB am Tag mit voller Geschwindigkeit, danach bis zu 1 Mbps für den Rest des Tages.',
    );
    expect(planText({ kind: 'daily', dailyMb: 2048, dataMb: 14336, days: 7 }, 'en', t)).toBe(
      'Nonstop · 2 GB a day · 7 days',
    );
    expect(planText({ kind: 'data', dataMb: 5120, days: 30 }, 'en', t)).toBe('5 GB, 30 days');
  });
});

describe('auto-extend', () => {
  const base: GhostAutoExtend = {
    on: false,
    days: null,
    allowedDays: [1, 3, 7],
    priceCents: null,
    paused: null,
    pausedAt: null,
    lastExtendedAt: null,
    endsAt: '2026-12-05T12:00:00.000Z',
  };
  const now = Date.parse('2026-12-01T00:00:00Z');

  it('is off by default, on with the next run 6 h before the end, paused with calm copy', () => {
    expect(autoExtendView(base, now)).toMatchObject({ mode: 'off', days: 1, nextAt: null });
    const on = autoExtendView({ ...base, on: true, days: 7, priceCents: 1490 }, now);
    expect(on.mode).toBe('on');
    expect(on.nextAt).toBe(Date.parse(base.endsAt!) - LEAD_MS);
    expect(autoExtendView({ ...base, on: true, days: 7 }, Date.parse(base.endsAt!)).nextAt).toBe(
      null,
    );
    const short = autoExtendView({ ...base, days: 7, paused: 'insufficient_credit' }, now);
    expect(short).toMatchObject({
      mode: 'paused',
      topup: true,
      pauseKey: 'autoExtend.paused.insufficient_credit',
    });
    for (const p of ['plan_unavailable', 'topup_not_supported', 'esim_not_eligible'] as const) {
      const v = autoExtendView({ ...base, paused: p }, now);
      expect(v.topup).toBe(false);
      expect(t(v.pauseKey!)).not.toBe(v.pauseKey);
    }
  });
});

describe('header status and accent', () => {
  const esim = (state: StatusEsim['state'], over: Partial<StatusEsim> = {}): StatusEsim => ({
    orderId: '00000000-0000-4000-8000-000000000001',
    orderNumber: 'GB-1',
    state,
    stateUpdatedAt: null,
    destination: { id: 'c:es', name: 'Spain' },
    planKind: 'data',
    planLabel: 'Spain · 5 GB · 30 days',
    dataTotalMb: 5120,
    dataUsedMb: 1844,
    dataLeftMb: 3276,
    dailyMb: null,
    expiresAt: null,
    usageAt: null,
    ...over,
  });
  const dest = (d: { name: string }) => d.name;

  it('turns green only while the primary eSIM is online', () => {
    expect(accentFor(esim('active'))).toBe('green');
    for (const s of ['ready', 'installed', 'depleted', 'expired'] as const)
      expect(accentFor(esim(s))).toBe('red');
    expect(accentFor(null)).toBe('red');
    expect(ACCENTS[accentFor(esim('active'))].accent).toBe('#3BE38A');
  });

  it('says what the eSIM is doing, from the API fields', () => {
    expect(statusLine(esim('active'), 'en', t, dest)?.text).toBe(
      'Online · Spain · 5 GB · 3.2 GB left',
    );
    expect(
      statusLine(esim('active', { planKind: 'daily', dailyMb: 2048 }), 'en', t, dest)?.text,
    ).toBe('Online · Spain · Nonstop 2 GB a day · 3.2 GB left');
    expect(statusLine(esim('ready'), 'en', t, dest)).toMatchObject({
      kind: 'ready',
      text: 'Ready to install',
    });
    expect(statusLine(esim('installed'), 'en', t, dest)?.text).toBe(
      'Installed · waiting for first connection',
    );
    expect(statusLine(esim('depleted'), 'en', t, dest)).toMatchObject({
      text: 'Depleted · Top up',
      action: true,
    });
    expect(statusLine(esim('expired'), 'en', t, dest)).toBeNull();
    expect(statusLine(null, 'en', t, dest)).toBeNull();
  });
});

describe('activation code fit', () => {
  it('fits one line down to 70 %, else wraps only after $', () => {
    expect(codeFit(30, 400)).toEqual({ fontSize: 18, wrap: false });
    const fit = codeFit(40, 320);
    expect(fit.wrap).toBe(false);
    expect(fit.fontSize).toBeGreaterThanOrEqual(18 * 0.7);
    expect(fit.fontSize * 0.6 * 40).toBeLessThanOrEqual(320);
    expect(codeFit(90, 300)).toEqual({ fontSize: 12.6, wrap: true });
    expect(breakAfterDollar('LPA:1$a.b$C-1')).toBe('LPA:1$​a.b$​C-1');
  });

  it('counts the system font scale (1.3 makes a code that fits at 1.0 too wide)', () => {
    const code = 'LPA:1$rsp.example-smdp.com$K2-1ABC23-1DEFG4H';
    const at1 = codeFit(code.length + 2, 500);
    const at13 = codeFit(code.length + 2, 500, 18, 0.7, { fontScale: 1.3 });
    expect(at13.fontSize).toBeLessThan(at1.fontSize);
    if (!at13.wrap) expect(at13.fontSize * 1.3 * 0.6 * (code.length + 2)).toBeLessThanOrEqual(500);
  });

  it('when it wraps, the longest $-segment still fits one line (no token broken)', () => {
    const code = `LPA:1$${'a'.repeat(30)}.example.com$${'M'.repeat(32)}`;
    const longest = longestSegment(code);
    expect(longest).toBe(43);
    for (const fontScale of [1, 1.3, 2]) {
      const f = codeFit(code.length + 2, 300, 18, 0.7, { fontScale, longest: longest + 2 });
      expect(f.wrap).toBe(true);
      expect(f.fontSize * fontScale * 0.6 * (longest + 2) <= 300 || f.fontSize === 9).toBe(true);
    }
  });
});

/* ------------------------------------------------------------------ demo API */

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
let clock = 0;
let token: string | null = null;
let api = createDemoGhostClient();
const solve = async (c: unknown) => {
  const s = await solvePow(GhostPowChallenge.parse(c), { yieldFn: async () => {} });
  if (!s) throw new Error('unsolvable');
  return s;
};
const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    const x = e as { status: number; code: string; details?: Record<string, unknown> };
    return { status: x.status, code: x.code, details: x.details };
  }
  throw new Error('expected a failure');
};
/**
 * An EXISTING demo account (phrase sign-in of a handle the demo doesn't know yet): it comes with
 * the seeded history (depleted Japan eSIM, expired Türkiye order). A new signup starts empty.
 */
const signup = async (handle: string) => {
  const pow = await solve(await api.pow({ query: { action: 'signin' } }));
  const s = await api.phraseSignin({
    body: { handle, phraseProof: await ghostPhraseProof(handle, PHRASE), pow },
  });
  token = GhostSessionToken.parse(s).token;
};
const topup = async (amountCents: number) =>
  api.credit.topup({
    body: { amountCents, asset: 'usdt-tron', pow: await solve(await api.checkoutPow()) },
  });
const buy = async (body: Record<string, unknown>) =>
  api.checkout({
    body: { ...body, pow: await solve(await api.checkoutPow()) } as never,
  });

beforeEach(() => {
  clock = Date.parse('2026-11-29T10:00:00Z');
  token = null;
  let a = 3;
  api = createDemoGhostClient({
    getGhostToken: () => token,
    now: () => clock,
    latencyMs: 0,
    random: () => {
      a = (a * 16807) % 2147483647;
      return a / 2147483647;
    },
  });
});

describe('demo credit + Nonstop', () => {
  it('sends Nonstop, featured groups and the credit limits with the plans', async () => {
    const p = GhostPlansResponse.parse(await api.plans());
    expect(p.featured.groups.map((g) => g.key)).toEqual([
      'global',
      'regions',
      'nonstop',
      'countries',
    ]);
    const ns = p.featured.groups.find((g) => g.key === 'nonstop')!.destinationIds;
    for (const id of ns) expect(p.destinations.find((d) => d.id === id)?.nonstop).toBeTruthy();
    expect(p.credit).toMatchObject({
      minTopupCents: 2500,
      maxTopupCents: 200_000,
      maxBalanceCents: 250_000,
    });
  });

  it('tops up (credited after 15 s), pays from credit, and asks for a top-up when short', async () => {
    await signup('wallet');
    const c0 = GhostCreditResponse.parse(await api.credit.get());
    expect(c0.balanceCents).toBe(0);
    const p = GhostPlansResponse.parse(await api.plans());
    const es = p.destinations.find((d) => d.id === 'c:es')!;
    const short = await errOf(
      buy({ destinationId: 'c:es', planId: es.plans[2]!.id, payWith: 'credit' }),
    );
    expect(short).toMatchObject({ status: 409, code: 'insufficient_credit' });
    const missing = Number(short.details?.shortCents);
    expect(missing).toBe(es.plans[2]!.prices.EUR);
    expect(suggestTopup(missing, creditLimits(p.credit))).toBe(2500);

    expect(await errOf(topup(2000))).toMatchObject({ status: 422, code: 'validation_failed' });
    expect(await errOf(topup(2550))).toMatchObject({ status: 422 });
    const t1 = GhostOrder.parse(await topup(2500));
    expect(t1).toMatchObject({ type: 'credit_topup', state: 'awaiting_payment' });
    expect(GhostCreditResponse.parse(await api.credit.get()).pendingTopups).toHaveLength(1);
    clock += DEMO_TOPUP_TIMELINE.credited;
    const c1 = GhostCreditResponse.parse(await api.credit.get());
    expect(c1.balanceCents).toBe(2500);
    expect(c1.history[0]).toMatchObject({ kind: 'topup', amountCents: 2500 });
    expect(c1.refundable.cents).toBe(2500);

    const paid = GhostOrder.parse(
      await buy({ destinationId: 'c:es', planId: es.plans[2]!.id, payWith: 'credit' }),
    );
    expect(paid).toMatchObject({ payWith: 'credit', state: 'paid', invoice: null });
    clock += DEMO_CREDIT_FULFIL_MS;
    expect((await api.order({ params: { id: paid.id } })).state).toBe('fulfilled');
    const c2 = GhostCreditResponse.parse(await api.credit.get());
    expect(c2.balanceCents).toBe(2500 - es.plans[2]!.prices.EUR);
    expect(c2.history[0]).toMatchObject({ kind: 'spend' });
  });

  it('keeps balance + unpaid top-ups within €2,500', async () => {
    await signup('limits');
    await topup(200_000);
    expect(await errOf(topup(60_000))).toMatchObject({
      status: 409,
      details: { reason: 'credit_limit' },
    });
    GhostOrder.parse(await topup(50_000));
  });

  it('validates Nonstop days and turns auto-extend on (or pauses it for short credit)', async () => {
    await signup('nonstop');
    const p = GhostPlansResponse.parse(await api.plans());
    const es = p.destinations.find((d) => d.id === 'c:es')!;
    const n = es.nonstop!;
    expect(
      await errOf(
        buy({ destinationId: 'c:es', planId: n.plans[0]!.id, days: 4, asset: 'btc-bitcoin' }),
      ),
    ).toMatchObject({
      status: 422,
      details: { 'body.days': ['not_offered'], allowedDays: nonstopDays(n) },
    });
    const o = GhostOrder.parse(
      await buy({ destinationId: 'c:es', planId: n.plans[0]!.id, days: 7, asset: 'btc-bitcoin' }),
    );
    expect(o.plan).toMatchObject({ kind: 'daily', days: 7, dailyMb: 2048 });
    clock += 30_000 + DEMO_ESIM_TIMELINE.active;
    const done = GhostOrder.parse(await api.order({ params: { id: o.id } }));
    expect(done.esim?.state).toBe('active');
    expect(done.autoExtend).toMatchObject({ on: false, paused: null });
    // Too little credit: paused at once in the demo, resumes when a top-up is credited.
    const paused = GhostOrder.parse(
      await api.autoExtend({ params: { id: o.id }, body: { on: true, days: 7 } }),
    );
    expect(paused.autoExtend).toMatchObject({ on: true, paused: 'insufficient_credit', days: 7 });
    await topup(2500);
    clock += DEMO_TOPUP_TIMELINE.credited;
    const resumed = GhostOrder.parse(await api.order({ params: { id: o.id } }));
    expect(resumed.autoExtend).toMatchObject({ on: true, paused: null });
    expect(
      await errOf(api.autoExtend({ params: { id: o.id }, body: { on: true, days: 4 } })),
    ).toMatchObject({ status: 422 });
    const off = GhostOrder.parse(
      await api.autoExtend({ params: { id: o.id }, body: { on: false } }),
    );
    expect(off.autoExtend?.on).toBe(false);
  });

  it('reports the header status: depleted seed, then ready → installed → active', async () => {
    await signup('status');
    const s0 = GhostStatusResponse.parse(await api.status());
    expect(s0.esim?.state).toBe('depleted');
    const p = GhostPlansResponse.parse(await api.plans());
    const us = p.destinations.find((d) => d.id === 'c:us')!;
    await buy({ destinationId: 'c:us', planId: us.plans[0]!.id, asset: 'btc-bitcoin' });
    clock += 30_000;
    expect(GhostStatusResponse.parse(await api.status()).esim?.state).toBe('ready');
    clock += DEMO_ESIM_TIMELINE.installed;
    expect(GhostStatusResponse.parse(await api.status()).esim?.state).toBe('installed');
    clock += DEMO_ESIM_TIMELINE.active - DEMO_ESIM_TIMELINE.installed;
    const s = GhostStatusResponse.parse(await api.status());
    expect(s.esim).toMatchObject({ state: 'active', planKind: 'data' });
    expect(accentFor(s.esim)).toBe('green');
  });

  it('asks before deleting an account that still has credit', async () => {
    await signup('forfeit');
    await topup(2500);
    clock += DEMO_TOPUP_TIMELINE.credited;
    expect(await errOf(api.deleteAccount({}))).toMatchObject({
      status: 409,
      details: { reason: 'credit_balance', balanceCents: 2500 },
    });
    await api.deleteAccount({ query: { forfeitCredit: true } });
    expect(await errOf(api.session())).toMatchObject({ status: 401 });
  });
});
