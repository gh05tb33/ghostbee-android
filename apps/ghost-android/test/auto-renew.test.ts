/** Data-plan auto-renew from credit: the view, the re-auth retry store, error mapping, demo API. */
import {
  type GhostAutoRenew,
  GhostOrder,
  GhostOrdersResponse,
  GhostPlansResponse,
  GhostPowChallenge,
  GhostSessionToken,
  ghostPhraseProof,
} from '@ghostbee/shared/ghost';
import { beforeEach, describe, expect, it } from 'vitest';
import { solvePow } from '../src/crypto/ghost-proto';
import {
  createDemoGhostClient,
  DEMO_CREDIT_FULFIL_MS,
  DEMO_ESIM_TIMELINE,
  DEMO_TIMELINE,
  DEMO_TOPUP_TIMELINE,
} from '../src/demo/fake-api';
import { autoRenewView, RENEW_MODES } from '../src/lib/auto-renew';
import { belowMinimum, topupAmountError } from '../src/lib/credit';
import { createAppI18n } from '../src/lib/i18n-core';
import { pendingAction } from '../src/state/pending';

const t = createAppI18n('en').t;
const NOW = Date.parse('2026-12-01T00:00:00Z');
const base: GhostAutoRenew = {
  on: false,
  mode: 'either',
  priceCents: 1290,
  paused: null,
  pausedAt: null,
  lastRenewedAt: null,
  nextCheck: '2026-12-20T11:45:00.000Z',
  renewals: { count: 1, max: 3, windowDays: 30 },
};

describe('auto-renew view', () => {
  it('is off by default; on shows the next expiry check except in data mode', () => {
    expect(autoRenewView(base, NOW)).toMatchObject({ mode: 'off', count: 1, max: 3 });
    expect(autoRenewView({ ...base, on: true }, NOW).nextAt).toBe(Date.parse(base.nextCheck!));
    expect(autoRenewView({ ...base, on: true, mode: 'data' }, NOW).nextAt).toBeNull();
    expect(RENEW_MODES).toEqual(['data', 'expiry', 'either']);
    expect(t('autoRenew.count', { count: 1, max: 3, days: 30 })).toBe(
      'Renewals in the last 30 days: 1 of 3',
    );
  });

  it('pauses with calm copy and the matching action', () => {
    const v = (paused: GhostAutoRenew['paused']) => autoRenewView({ ...base, paused }, NOW);
    expect(v('insufficient_credit')).toMatchObject({ mode: 'paused', action: 'topup' });
    expect(v('cap_reached')).toMatchObject({ action: 'turnOnAgain' });
    expect(v('plan_unavailable')).toMatchObject({ action: 'newPlan' });
    expect(v('esim_not_eligible').action).toBeNull();
    expect(t(v('cap_reached').pauseKey!, { max: 3, days: 30 })).toBe(
      'Paused after 3 renewals in 30 days, to keep your credit safe. Turn it on again to go on.',
    );
  });
});

describe('re-auth retry', () => {
  it('runs the stored choice only after a successful re-auth, once', () => {
    pendingAction.set('autoRenew:1', { on: true, mode: 'data' });
    expect(pendingAction.take('autoExtend:1')).toBeNull();
    const backedOut = pendingAction.take<{ mode: string }>('autoRenew:1');
    expect(backedOut).toMatchObject({ confirmed: false, payload: { mode: 'data' } });
    expect(pendingAction.take('autoRenew:1')).toBeNull();
    pendingAction.set('autoExtend:1', { on: true, days: 7 });
    pendingAction.confirm();
    expect(pendingAction.take('autoExtend:1')).toMatchObject({
      confirmed: true,
      payload: { days: 7 },
    });
  });
});

describe('top-up and coin errors', () => {
  it('maps 422 out_of_range / whole_euros and 409 below_minimum', () => {
    const e = (field: string) => ({
      code: 'validation_failed',
      details: { 'body.amountCents': [field], minTopupCents: 2500, maxTopupCents: 200_000 },
    });
    expect(topupAmountError(e('whole_euros'), 2550)).toMatchObject({ problem: 'whole' });
    expect(topupAmountError(e('out_of_range'), 1000)).toMatchObject({ problem: 'min' });
    expect(topupAmountError(e('out_of_range'), 300_000)).toMatchObject({ problem: 'max' });
    expect(topupAmountError({ code: 'conflict' }, 1)).toBeNull();
    expect(
      belowMinimum({
        code: 'crypto_unavailable',
        details: { reason: 'below_minimum', asset: 'usdc-ethereum', minOrderEurCents: 3000 },
      }),
    ).toEqual({ asset: 'usdc-ethereum', minOrderEurCents: 3000 });
    expect(belowMinimum({ code: 'crypto_unavailable', details: {} })).toBeNull();
    expect(t('checkout.belowMinimumCoin', { symbol: 'USDC', price: '€30.00' })).toBe(
      'USDC works from €30.00. Choose another coin or a larger amount.',
    );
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
    return { status: x.status, code: x.code, reason: x.details?.reason };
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
const topup = async (amountCents: number) => {
  await api.credit.topup({
    body: { amountCents, asset: 'usdt-tron', pow: await solve(await api.checkoutPow()) },
  });
  clock += DEMO_TOPUP_TIMELINE.credited;
};
const order = async (id: string) => GhostOrder.parse(await api.order({ params: { id } }));
const japan = async () =>
  GhostOrdersResponse.parse(await api.orders()).items.find((o) => o.destination.id === 'c:jp')!;

beforeEach(() => {
  clock = Date.parse('2026-11-29T10:00:00Z');
  token = null;
  let a = 11;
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

describe('demo auto-renew', () => {
  it('shows the seeded cap state, then renews as a new eSIM once credit covers it', async () => {
    await signup('renewer');
    const jp = await japan();
    const seeded = await order(jp.id);
    expect(seeded.autoRenew).toMatchObject({
      on: false,
      paused: 'cap_reached',
      renewals: { count: 3, max: 3, windowDays: 30 },
    });
    // Turn on again (recent sign-in): the depleted eSIM is due, but there is no credit.
    const short = GhostOrder.parse(
      await api.autoRenew({ params: { id: jp.id }, body: { on: true, mode: 'data' } }),
    );
    expect(short.autoRenew).toMatchObject({
      on: true,
      mode: 'data',
      paused: 'insufficient_credit',
      renewals: { count: 0 },
    });
    // A top-up resumes it; the renewal is paid from credit and delivered as a new eSIM.
    await topup(2500);
    const list = GhostOrdersResponse.parse(await api.orders()).items;
    const renewed = list.find((o) => o.destination.id === 'c:jp' && o.id !== jp.id)!;
    expect(renewed).toMatchObject({ payWith: 'credit' });
    clock += DEMO_CREDIT_FULFIL_MS;
    const n = await order(renewed.id);
    expect(n.renewal).toEqual({ ofOrderNumber: jp.number, delivery: 'new_esim' });
    expect(n.esim?.state).toBe('ready');
    expect(n.autoRenew).toMatchObject({ on: true, mode: 'data', renewals: { count: 1 } });
    // The setting moved to the new eSIM.
    expect((await order(jp.id)).autoRenew?.on).toBe(false);
  });

  it('renews a live data plan when it is used up, then stops at the cap', async () => {
    await signup('heavy');
    await topup(200_000);
    const p = GhostPlansResponse.parse(await api.plans());
    const us = p.destinations.find((d) => d.id === 'c:us')!;
    const one = us.plans.find((x) => x.dataMb === 1024)!;
    let cur = GhostOrder.parse(
      await api.checkout({
        body: {
          destinationId: 'c:us',
          planId: one.id,
          payWith: 'credit',
          pow: await solve(await api.checkoutPow()),
        },
      }),
    );
    clock += DEMO_CREDIT_FULFIL_MS;
    const on = GhostOrder.parse(
      await api.autoRenew({ params: { id: cur.id }, body: { on: true, mode: 'either' } }),
    );
    expect(on.autoRenew).toMatchObject({ on: true, paused: null });
    // Each 1 GB eSIM is used up ~9 minutes after it goes online (demo rate).
    const useUp = DEMO_ESIM_TIMELINE.active + (1024 / 2) * 1000 + 1000;
    for (let i = 1; i <= 3; i++) {
      clock += useUp;
      const items = GhostOrdersResponse.parse(await api.orders()).items;
      const next = items.find(
        (o) => o.destination.id === 'c:us' && o.id !== cur.id && o.createdAt > cur.createdAt,
      );
      expect(next, `renewal ${i}`).toBeTruthy();
      clock += DEMO_CREDIT_FULFIL_MS;
      cur = await order(next!.id);
      expect(cur.autoRenew?.renewals.count).toBe(i);
    }
    clock += useUp;
    const capped = await order(cur.id);
    expect(capped.esim?.state).toBe('depleted');
    expect(capped.autoRenew).toMatchObject({ on: false, paused: 'cap_reached' });
    const off = GhostOrder.parse(
      await api.autoRenew({ params: { id: cur.id }, body: { on: false } }),
    );
    expect(off.autoRenew).toMatchObject({ on: false, paused: null });
  });

  it('refuses Nonstop orders and needs a recent sign-in to turn it on', async () => {
    await signup('rules');
    const p = GhostPlansResponse.parse(await api.plans());
    const es = p.destinations.find((d) => d.id === 'c:es')!;
    const ns = GhostOrder.parse(
      await api.checkout({
        body: {
          destinationId: 'c:es',
          planId: es.nonstop!.plans[0]!.id,
          days: 7,
          asset: 'btc-bitcoin',
          pow: await solve(await api.checkoutPow()),
        },
      }),
    );
    clock += DEMO_TIMELINE.fulfilled;
    expect(ns.autoRenew).toBeNull();
    expect(await errOf(api.autoRenew({ params: { id: ns.id }, body: { on: true } }))).toMatchObject(
      { status: 409, reason: 'not_data_plan' },
    );
    clock += 60 * 60_000; // the sign-in is no longer recent
    const jp = await japan();
    expect(await errOf(api.autoRenew({ params: { id: jp.id }, body: { on: true } }))).toMatchObject(
      { status: 401, reason: 'reauth_required' },
    );
    // Turning it off never needs one.
    GhostOrder.parse(await api.autoRenew({ params: { id: jp.id }, body: { on: false } }));
  });
});
