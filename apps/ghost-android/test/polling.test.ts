import type { GhostOrderState } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import {
  createPoller,
  EXPIRY_GRACE_MS,
  MAX_ERRORS,
  MAX_RUN_MS,
  nextPollDelay,
} from '../src/lib/polling';

const T0 = Date.parse('2026-11-29T12:00:00Z');
const base = { startedAt: T0, now: T0, attempt: 0, errors: 0 };

describe('nextPollDelay', () => {
  it('backs off per state up to a cap', () => {
    const d = (state: GhostOrderState, attempt: number) =>
      nextPollDelay({ ...base, state, attempt, expiresAt: '2026-11-29T12:30:00Z' });
    expect([0, 1, 2, 3, 10].map((a) => d('awaiting_payment', a))).toEqual([
      10_000, 15_000, 22_500, 33_750, 60_000,
    ]);
    expect(d('confirming', 0)).toBe(15_000);
    expect(d('confirming', 20)).toBe(60_000);
    expect(d('paid', 0)).toBe(5_000);
    expect(d('paid', 20)).toBe(30_000);
  });

  it('never polls final or support states', () => {
    for (const s of [
      'fulfilled',
      'underpaid',
      'held',
      'expired',
      'canceled',
      'refunded',
      'failed',
    ] as const)
      expect(nextPollDelay({ ...base, state: s })).toBeNull();
  });

  it('stops after invoice expiry + grace', () => {
    const expiresAt = '2026-11-29T12:30:00Z';
    const exp = Date.parse(expiresAt);
    expect(
      nextPollDelay({
        ...base,
        state: 'awaiting_payment',
        expiresAt,
        now: exp + EXPIRY_GRACE_MS - 1,
      }),
    ).not.toBeNull();
    expect(
      nextPollDelay({ ...base, state: 'awaiting_payment', expiresAt, now: exp + EXPIRY_GRACE_MS }),
    ).toBeNull();
  });

  it('stops after the maximum run time even while confirming', () => {
    expect(
      nextPollDelay({ ...base, state: 'confirming', now: T0 + MAX_RUN_MS - 1 }),
    ).not.toBeNull();
    expect(nextPollDelay({ ...base, state: 'confirming', now: T0 + MAX_RUN_MS })).toBeNull();
  });

  it('doubles on errors, honours Retry-After and gives up after MAX_ERRORS', () => {
    expect(nextPollDelay({ ...base, state: 'paid', errors: 1 })).toBe(10_000);
    expect(nextPollDelay({ ...base, state: 'paid', errors: 4 })).toBe(80_000);
    expect(nextPollDelay({ ...base, state: 'awaiting_payment', errors: 4, attempt: 5 })).toBe(
      120_000,
    );
    expect(nextPollDelay({ ...base, state: 'paid', retryAfter: 90 })).toBe(90_000);
    expect(nextPollDelay({ ...base, state: 'paid', errors: MAX_ERRORS })).toBeNull();
  });
});

describe('createPoller', () => {
  type O = { state: GhostOrderState; expiresAt: string };
  function harness(responses: (O | Error)[]) {
    let now = T0;
    const timers: { fn: () => void; at: number }[] = [];
    const seen: GhostOrderState[] = [];
    let stopped = 0;
    let calls = 0;
    const p = createPoller<O>({
      fetch: async () => {
        const r = responses[Math.min(calls++, responses.length - 1)]!;
        if (r instanceof Error) throw r;
        return r;
      },
      stateOf: (o) => o,
      onValue: (o) => seen.push(o.state),
      onStop: () => stopped++,
      now: () => now,
      setTimer: (fn, ms) => {
        const t = { fn, at: now + ms };
        timers.push(t);
        return t;
      },
      clearTimer: (h) => {
        const i = timers.indexOf(h as never);
        if (i >= 0) timers.splice(i, 1);
      },
      retryAfterOf: () => undefined,
    });
    const step = async () => {
      const t = timers.shift();
      if (!t) return false;
      now = t.at;
      t.fn();
      await new Promise((r) => setTimeout(r, 0));
      return true;
    };
    return {
      p,
      step,
      seen,
      timers,
      get stopped() {
        return stopped;
      },
      get calls() {
        return calls;
      },
    };
  }
  const exp = '2026-11-29T12:30:00Z';

  it('follows the order to fulfilled and stops by itself', async () => {
    const h = harness([
      { state: 'awaiting_payment', expiresAt: exp },
      { state: 'confirming', expiresAt: exp },
      { state: 'paid', expiresAt: exp },
      { state: 'fulfilled', expiresAt: exp },
    ]);
    h.p.start({ state: 'awaiting_payment', expiresAt: exp });
    while (await h.step()) {}
    expect(h.seen).toEqual(['awaiting_payment', 'confirming', 'paid', 'fulfilled']);
    expect(h.stopped).toBe(1);
    expect(h.p.running).toBe(false);
  });

  it('stops after expiry + grace when nothing is paid (no endless polling)', async () => {
    const h = harness([{ state: 'awaiting_payment', expiresAt: exp }]);
    h.p.start({ state: 'awaiting_payment', expiresAt: exp });
    let n = 0;
    while ((await h.step()) && n < 1000) n++;
    expect(h.stopped).toBe(1);
    // 40 min window (30 min quote + 10 min grace) at ≥10 s → well under 1000 polls.
    expect(h.calls).toBeLessThan(60);
  });

  it('gives up after repeated errors and can be restarted', async () => {
    const h = harness([new Error('offline')]);
    h.p.start({ state: 'paid', expiresAt: exp });
    while (await h.step()) {}
    expect(h.calls).toBe(MAX_ERRORS);
    expect(h.stopped).toBe(1);
    h.p.start({ state: 'paid', expiresAt: exp });
    expect(h.p.running).toBe(true);
    h.p.stop();
    expect(h.timers).toHaveLength(0);
  });
});
