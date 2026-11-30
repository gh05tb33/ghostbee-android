/**
 * Order status polling (lib/polling.ts) under random sequences of answers and failures: it never
 * polls forever, honours expiry + grace, the 60-minute run and 5 errors in a row, backs off within
 * its caps, and stop() / restart behave while a request is in flight.
 */

import { createHash } from 'node:crypto';
import type { GhostOrderState } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { ORDER_VIEWS } from '../src/lib/order-view';
import {
  createPoller,
  EXPIRY_GRACE_MS,
  MAX_ERRORS,
  MAX_RUN_MS,
  nextPollDelay,
} from '../src/lib/polling';

const T0 = Date.parse('2026-11-29T12:00:00Z');
const STATES = Object.keys(ORDER_VIEWS) as GhostOrderState[];
const POLLED: GhostOrderState[] = ['awaiting_payment', 'confirming', 'paid'];

function rng(seed: string) {
  let i = 0;
  return (max: number) =>
    Number.parseInt(createHash('sha256').update(`${seed}:${i++}`).digest('hex').slice(0, 12), 16) %
    max;
}

describe('nextPollDelay (fuzz)', () => {
  it('is null for every state that does not poll, whatever the counters', () => {
    const r = rng('nopoll');
    for (const state of STATES.filter((s) => !POLLED.includes(s)))
      for (let i = 0; i < 200; i++)
        expect(
          nextPollDelay({
            state,
            startedAt: T0,
            now: T0 + r(MAX_RUN_MS),
            attempt: r(50),
            errors: r(MAX_ERRORS),
            expiresAt: new Date(T0 + 30 * 60_000).toISOString(),
          }),
        ).toBeNull();
  });

  it('stays within 5 s … 120 s (or the Retry-After) for 5000 random contexts', () => {
    const r = rng('bounds');
    for (let i = 0; i < 5000; i++) {
      const state = POLLED[r(3)]!;
      const retryAfter = r(4) === 0 ? r(600) : undefined;
      const d = nextPollDelay({
        state,
        startedAt: T0,
        now: T0 + r(MAX_RUN_MS + 600_000),
        attempt: r(40),
        errors: r(MAX_ERRORS + 2),
        retryAfter,
        expiresAt: r(5) ? new Date(T0 + r(90) * 60_000).toISOString() : null,
      });
      if (d === null) continue;
      expect(d).toBeGreaterThanOrEqual(5_000);
      expect(d).toBeLessThanOrEqual(Math.max(120_000, (retryAfter ?? 0) * 1000));
      expect(Number.isInteger(d)).toBe(true);
    }
  });

  it('never grows when the attempt count grows (monotonic backoff to the cap)', () => {
    for (const state of POLLED) {
      let last = 0;
      for (let a = 0; a < 30; a++) {
        const d = nextPollDelay({ state, startedAt: T0, now: T0, attempt: a, errors: 0 })!;
        expect(d).toBeGreaterThanOrEqual(last);
        last = d;
      }
      expect(last).toBe(state === 'paid' ? 30_000 : 60_000);
    }
  });

  it('ignores a garbage or missing expiry (falls back to the 60-minute run limit)', () => {
    for (const expiresAt of ['soon', '', null, undefined]) {
      const c = {
        state: 'awaiting_payment' as const,
        startedAt: T0,
        attempt: 0,
        errors: 0,
        expiresAt,
      };
      expect(nextPollDelay({ ...c, now: T0 + MAX_RUN_MS - 1 })).not.toBeNull();
      expect(nextPollDelay({ ...c, now: T0 + MAX_RUN_MS })).toBeNull();
    }
  });

  it('ignores a zero, negative or NaN Retry-After', () => {
    for (const retryAfter of [0, -5, Number.NaN])
      expect(
        nextPollDelay({ state: 'paid', startedAt: T0, now: T0, attempt: 0, errors: 0, retryAfter }),
      ).toBe(5_000);
  });

  it('the expiry grace applies to awaiting_payment only (confirming keeps going)', () => {
    const expiresAt = new Date(T0 + 5 * 60_000).toISOString();
    const late = T0 + 5 * 60_000 + EXPIRY_GRACE_MS + 1;
    const c = { startedAt: T0, now: late, attempt: 0, errors: 0, expiresAt };
    expect(nextPollDelay({ ...c, state: 'awaiting_payment' })).toBeNull();
    expect(nextPollDelay({ ...c, state: 'confirming' })).not.toBeNull();
    expect(nextPollDelay({ ...c, state: 'paid' })).not.toBeNull();
  });
});

/* ------------------------------------------------------------------ the poller */

type O = { state: GhostOrderState; expiresAt: string | null };

/** Fake timers + a fetch whose answers the test controls (immediate or deferred). */
function harness(answer: (call: number, now: number) => O | Error, opts: { defer?: boolean } = {}) {
  let now = T0;
  const timers: { fn: () => void; at: number; id: number }[] = [];
  const fetches: number[] = [];
  const values: O[] = [];
  let stops = 0;
  let ids = 0;
  const pending: { resolve: () => void }[] = [];
  const p = createPoller<O>({
    fetch: () => {
      const call = fetches.length;
      fetches.push(now);
      const v = answer(call, now);
      const settle = () => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
      if (!opts.defer) return settle();
      return new Promise<O>((res, rej) => {
        pending.push({ resolve: () => settle().then(res, rej) });
      });
    },
    stateOf: (o) => o,
    onValue: (o) => values.push(o),
    onStop: () => stops++,
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { fn, at: now + ms, id: ++ids };
      timers.push(t);
      timers.sort((a, b) => a.at - b.at);
      return t;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as never);
      if (i >= 0) timers.splice(i, 1);
    },
    retryAfterOf: (e) => (e as { retryAfter?: number }).retryAfter,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  /** Fires the next timer (and lets its fetch settle). False when no timer is left. */
  const step = async () => {
    const t = timers.shift();
    if (!t) return false;
    now = Math.max(now, t.at);
    t.fn();
    await flush();
    return true;
  };
  const run = async (limit = 10_000) => {
    let n = 0;
    while ((await step()) && ++n < limit) {}
    return n;
  };
  return {
    p,
    step,
    run,
    timers,
    fetches,
    values,
    pending,
    flush,
    get stops() {
      return stops;
    },
    get now() {
      return now;
    },
    set now(v: number) {
      now = v;
    },
  };
}

const EXP = new Date(T0 + 30 * 60_000).toISOString();

describe('createPoller never polls forever (random runs)', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i))('seed %i', async (seed) => {
    const r = rng(`run${seed}`);
    const start = POLLED[r(3)]!;
    // Random answers: mostly the same state, some errors (some with Retry-After), rare advances.
    let state: GhostOrderState = start;
    const h = harness(() => {
      const x = r(20);
      if (x < 4) return Object.assign(new Error('offline'), r(3) ? {} : { retryAfter: 1 + r(120) });
      if (x === 19 && state !== 'paid')
        state = state === 'awaiting_payment' ? 'confirming' : 'paid';
      if (x === 18 && r(4) === 0) state = 'fulfilled';
      return { state, expiresAt: EXP };
    });
    h.p.start({ state: start, expiresAt: EXP });
    const steps = await h.run();
    expect(steps).toBeLessThan(10_000);
    expect(h.p.running).toBe(false);
    expect(h.timers).toHaveLength(0);
    expect(h.stops).toBe(1);
    // Hard limits: nothing after the run window (plus one capped delay), at most 2-minute gaps
    // between polls except when the server asked for more with Retry-After.
    for (const at of h.fetches) expect(at - T0).toBeLessThanOrEqual(MAX_RUN_MS + 120_000);
    // ≥ 5 s between two polls.
    for (let i = 1; i < h.fetches.length; i++)
      expect(h.fetches[i]! - h.fetches[i - 1]!).toBeGreaterThanOrEqual(5_000);
    // Never more polls than one every 5 s for an hour.
    expect(h.fetches.length).toBeLessThanOrEqual(MAX_RUN_MS / 5_000 + 1);
  });

  it('awaiting payment stops after expiry + 10 min grace (at most one capped delay past it)', async () => {
    const h = harness(() => ({ state: 'awaiting_payment', expiresAt: EXP }));
    h.p.start({ state: 'awaiting_payment', expiresAt: EXP });
    await h.run();
    const end = Date.parse(EXP) + EXPIRY_GRACE_MS;
    // The last poll is the one scheduled before the end (≤ 60 s later); nothing after it.
    expect(h.fetches.filter((t) => t >= end).length).toBeLessThanOrEqual(1);
    expect(h.fetches.at(-1)!).toBeLessThan(end + 60_000);
    expect(h.stops).toBe(1);
  });

  it('stops after exactly MAX_ERRORS failures in a row, and a success resets the count', async () => {
    const seq = [1, 1, 1, 1, 0, 1, 1, 1, 1, 1]; // 1 = error
    const h = harness((call) => (seq[call] ? new Error('5xx') : { state: 'paid', expiresAt: EXP }));
    h.p.start({ state: 'paid', expiresAt: EXP });
    await h.run();
    expect(h.fetches).toHaveLength(10);
    expect(h.values).toHaveLength(1);
    expect(h.stops).toBe(1);
  });

  it('a state change restarts the backoff at the new state’s first delay', async () => {
    const answers: GhostOrderState[] = [
      'awaiting_payment',
      'awaiting_payment',
      'awaiting_payment',
      'confirming',
      'paid',
      'fulfilled',
    ];
    const h = harness((call) => ({
      state: answers[Math.min(call, answers.length - 1)]!,
      expiresAt: EXP,
    }));
    h.p.start({ state: 'awaiting_payment', expiresAt: EXP });
    await h.run();
    const gaps = h.fetches.map((t, i) => t - (i ? h.fetches[i - 1]! : T0));
    // 10 s, 15 s, 22.5 s, 33.75 s (still awaiting), then confirming 15 s, then paid 5 s.
    expect(gaps).toEqual([10_000, 15_000, 22_500, 33_750, 15_000, 5_000]);
    expect(h.values.at(-1)!.state).toBe('fulfilled');
  });

  it('a fulfilled first answer means no timer at all', () => {
    const h = harness(() => ({ state: 'fulfilled', expiresAt: null }));
    h.p.start({ state: 'fulfilled', expiresAt: null });
    expect(h.timers).toHaveLength(0);
    expect(h.p.running).toBe(false);
    expect(h.stops).toBe(1);
  });

  it('stop() while a request is in flight drops its answer and schedules nothing', async () => {
    const h = harness(() => ({ state: 'paid', expiresAt: EXP }), { defer: true });
    h.p.start({ state: 'paid', expiresAt: EXP });
    await h.step(); // timer fired, fetch pending
    expect(h.pending).toHaveLength(1);
    h.p.stop();
    h.pending[0]!.resolve();
    await h.flush();
    expect(h.values).toHaveLength(0);
    expect(h.timers).toHaveLength(0);
    expect(h.stops).toBe(0);
  });

  it('stop() is idempotent and start() replaces a waiting timer (one timer at a time)', () => {
    const h = harness(() => ({ state: 'paid', expiresAt: EXP }));
    h.p.start({ state: 'paid', expiresAt: EXP });
    h.p.start({ state: 'paid', expiresAt: EXP });
    expect(h.timers).toHaveLength(1);
    h.p.stop();
    h.p.stop();
    expect(h.timers).toHaveLength(0);
  });

  // start() during an in-flight poll ("Check now" / re-open while a check is running): the old
  // tick belongs to an older run (generation) and never schedules a second timer chain.
  it('restarting while a poll is in flight keeps a single timer chain', async () => {
    const h = harness(() => ({ state: 'paid', expiresAt: EXP }), { defer: true });
    h.p.start({ state: 'paid', expiresAt: EXP });
    await h.step(); // fetch of run 1 pending
    h.p.start({ state: 'paid', expiresAt: EXP }); // "Check now"
    h.pending[0]!.resolve();
    await h.flush();
    expect(h.timers).toHaveLength(1);
  });

  // A Retry-After longer than what is left of the window (expiry + grace or 60 min) stops the
  // run instead of one request past the stop rule.
  it('a huge Retry-After does not cause a poll after the polling window', async () => {
    let calls = 0;
    const h = harness(() =>
      calls++ === 0
        ? Object.assign(new Error('429'), { retryAfter: 3 * 3600 })
        : { state: 'confirming', expiresAt: EXP },
    );
    h.p.start({ state: 'confirming', expiresAt: EXP });
    await h.run();
    for (const at of h.fetches) expect(at - T0).toBeLessThan(MAX_RUN_MS);
  });
});
