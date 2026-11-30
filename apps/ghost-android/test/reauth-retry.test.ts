/**
 * "Needs a recent sign-in" round trip (E2E 2026-11-29): the refund request and auto-extend answer
 * 401 reauth_required on an old session; the screen stores its choice (state/pending.ts), the
 * re-auth screen signs in with the phrase and confirms, and the screen sends the SAME request
 * again with the fresh token, which then succeeds. Runs against the demo API (same reasons and
 * statuses as the real one).
 */
import { GHOST_TOKEN_PREFIX, GhostPowChallenge, ghostPhraseProof } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { solvePow } from '../src/crypto/ghost-proto';
import { createDemoGhostClient, DEMO_TIMELINE, DEMO_TOPUP_TIMELINE } from '../src/demo/fake-api';
import { isReauthRequired } from '../src/lib/errors';
import { pendingAction } from '../src/state/pending';

const PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function setup(handle: string) {
  let clock = Date.parse('2026-11-29T10:00:00Z');
  // A token from an earlier app start: the demo revives it as a sign-in 2 h ago (not recent).
  let token: string | null = `${GHOST_TOKEN_PREFIX}demo.${handle}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
  const api = createDemoGhostClient({ getGhostToken: () => token, now: () => clock, latencyMs: 0 });
  const solve = async (c: unknown) =>
    (await solvePow(GhostPowChallenge.parse(c), { yieldFn: async () => {} }))!;
  /** What ReauthScreen does: phrase sign-in, end the old session, keep the new one, confirm. */
  const reauth = async () => {
    const fresh = await api.phraseSignin({
      body: {
        handle,
        phraseProof: await ghostPhraseProof(handle, PHRASE),
        pow: await solve(await api.pow({ query: { action: 'signin' } })),
      },
    });
    await api.signOut().catch(() => {});
    token = fresh.token;
    pendingAction.confirm();
  };
  return { api, solve, reauth, tick: (ms: number) => (clock += ms) };
}

describe('re-auth, then the same request again', () => {
  it('refund request: 401 reauth_required → phrase sign-in → 201', async () => {
    const { api, solve, reauth, tick } = setup('retry_owl');
    // Revived account: first phrase sign-in sets its phrase; top up so there is something to refund.
    await api.credit.get();
    const tp = await api.credit.topup({
      body: { amountCents: 2500, asset: 'usdt-tron', pow: await solve(await api.checkoutPow()) },
    });
    expect(tp.type).toBe('credit_topup');
    tick(DEMO_TOPUP_TIMELINE.credited + 1);
    let err: unknown;
    try {
      await api.credit.refundRequest();
    } catch (e) {
      err = e;
    }
    expect(isReauthRequired(err)).toBe(true);
    pendingAction.set('creditRefund', true);
    await reauth();
    // The screen, shown again, takes the confirmed action and sends it.
    const p = pendingAction.take('creditRefund');
    expect(p?.confirmed).toBe(true);
    const r = await api.credit.refundRequest();
    expect(r.request).toMatchObject({ status: 'open', refundableCents: 2500 });
    expect(pendingAction.take('creditRefund')).toBeNull();
  });

  it('auto-extend: the stored days are sent again after the re-auth', async () => {
    const { api, solve, reauth, tick } = setup('extend_owl');
    const plans = await api.plans();
    const es = plans.destinations.find((d) => d.id === 'c:es')!;
    const plan = es.nonstop!.plans[0]!;
    const o = await api.checkout({
      body: {
        destinationId: 'c:es',
        planId: plan.id,
        days: plan.days,
        payWith: 'crypto',
        asset: 'btc-bitcoin',
        pow: await solve(await api.checkoutPow()),
      },
    });
    tick(DEMO_TIMELINE.fulfilled + 1);
    const key = `autoExtend:${o.id}`;
    let err: unknown;
    try {
      await api.autoExtend({ params: { id: o.id }, body: { on: true, days: plan.days } });
    } catch (e) {
      err = e;
    }
    expect(isReauthRequired(err)).toBe(true);
    pendingAction.set(key, { on: true, days: plan.days });
    await reauth();
    const p = pendingAction.take<{ on: boolean; days: number }>(key)!;
    expect(p).toMatchObject({ confirmed: true, payload: { on: true, days: plan.days } });
    const after = await api.autoExtend({
      params: { id: o.id },
      body: { on: p.payload.on, days: p.payload.days },
    });
    // On, or paused for short credit (demo shortcut) — never another reauth_required.
    expect(after.autoExtend?.days).toBe(plan.days);
  });

  it('backing out of the re-auth drops the stored action (never sent later by surprise)', () => {
    pendingAction.set('creditRefund', true);
    // No confirm(): the screen shows again after Back.
    expect(pendingAction.take('creditRefund')?.confirmed).toBe(false);
    expect(pendingAction.take('creditRefund')).toBeNull();
  });
});
