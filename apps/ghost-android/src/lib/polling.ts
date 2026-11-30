/**
 * Order status polling with backoff that stops on its own (never polls forever):
 *
 * - awaiting_payment: every 10 s, ×1.5 up to 60 s, until the invoice expires + 10 min grace
 *   (a payment sent at the last second still shows up);
 * - confirming / paid: every 15 s / 5 s, ×1.5 up to 60 s / 30 s, for at most 60 min from the
 *   start of this polling run;
 * - errors double the delay (max 2 min) and honour Retry-After; 5 errors in a row stop it;
 * - any other state: no polling.
 *
 * After a stop the screen offers "Check now", which starts a fresh run. The server checks the
 * chain at most every 15 s per order, so faster polling would not help.
 */
import type { GhostOrderState } from '@ghostbee/shared/ghost';
import { orderView } from './order-view';

export const EXPIRY_GRACE_MS = 10 * 60_000;
export const MAX_RUN_MS = 60 * 60_000;
export const MAX_ERRORS = 5;

interface Curve {
  first: number;
  max: number;
}
const CURVES: Partial<Record<GhostOrderState, Curve>> = {
  awaiting_payment: { first: 10_000, max: 60_000 },
  confirming: { first: 15_000, max: 60_000 },
  paid: { first: 5_000, max: 30_000 },
};

export interface PollContext {
  state: GhostOrderState;
  /** Invoice expiry (ISO) when there is an invoice. */
  expiresAt?: string | null;
  /** When this polling run started (ms). */
  startedAt: number;
  now: number;
  /** Successful polls in a row in the current state. */
  attempt: number;
  /** Failed polls in a row. */
  errors: number;
  /** Seconds from a 429's Retry-After. */
  retryAfter?: number;
}

/** Delay before the next poll in ms, or null to stop. */
export function nextPollDelay(c: PollContext): number | null {
  if (!orderView(c.state).poll) return null;
  const curve = CURVES[c.state];
  if (!curve) return null;
  if (c.errors >= MAX_ERRORS) return null;
  let end = c.startedAt + MAX_RUN_MS;
  if (c.state === 'awaiting_payment' && c.expiresAt) {
    const exp = Date.parse(c.expiresAt) + EXPIRY_GRACE_MS;
    if (Number.isFinite(exp)) end = Math.min(end, exp);
  }
  if (c.now >= end) return null;
  let d = Math.min(curve.max, Math.round(curve.first * 1.5 ** Math.max(0, c.attempt)));
  if (c.errors > 0) d = Math.min(120_000, d * 2 ** c.errors);
  if (c.retryAfter && c.retryAfter > 0 && c.retryAfter * 1000 > d) {
    // The server asked us to wait longer than what is left of the window: stop now ("Check
    // now" starts a fresh run) instead of one request after the window closed.
    if (c.now + c.retryAfter * 1000 >= end) return null;
    d = c.retryAfter * 1000;
  }
  return d;
}

export interface PollerDeps<T> {
  fetch: () => Promise<T>;
  stateOf: (value: T) => { state: GhostOrderState; expiresAt?: string | null };
  onValue: (value: T) => void;
  onError?: (error: unknown) => void;
  /** Polling stopped by itself (not by `stop()`). */
  onStop?: () => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  retryAfterOf?: (error: unknown) => number | undefined;
}

/** Runs nextPollDelay against a fetcher; `start(initial)` after the first load, `stop()` on unmount. */
export function createPoller<T>(deps: PollerDeps<T>) {
  const now = deps.now ?? Date.now;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let handle: unknown = null;
  let running = false;
  let ctx: PollContext | null = null;
  /** Run generation: a tick of an older run (stopped or restarted) never schedules again. */
  let gen = 0;

  const schedule = () => {
    if (!running || !ctx) return;
    if (handle !== null) clearTimer(handle);
    const d = nextPollDelay({ ...ctx, now: now() });
    if (d === null) {
      running = false;
      deps.onStop?.();
      return;
    }
    handle = setTimer(tick, d);
  };

  const tick = async () => {
    handle = null;
    const run = gen;
    if (!running || !ctx) return;
    try {
      const v = await deps.fetch();
      if (!running || run !== gen) return;
      const s = deps.stateOf(v);
      ctx = {
        ...ctx,
        attempt: s.state === ctx.state ? ctx.attempt + 1 : 0,
        state: s.state,
        expiresAt: s.expiresAt ?? ctx.expiresAt,
        errors: 0,
        retryAfter: undefined,
      };
      deps.onValue(v);
    } catch (e) {
      if (!running || run !== gen) return;
      ctx = { ...ctx, errors: ctx.errors + 1, retryAfter: deps.retryAfterOf?.(e) };
      deps.onError?.(e);
    }
    schedule();
  };

  return {
    start(initial: T) {
      this.stop();
      const s = deps.stateOf(initial);
      running = true;
      ctx = {
        state: s.state,
        expiresAt: s.expiresAt,
        startedAt: now(),
        now: now(),
        attempt: 0,
        errors: 0,
      };
      schedule();
    },
    stop() {
      gen++;
      running = false;
      if (handle !== null) clearTimer(handle);
      handle = null;
    },
    get running() {
      return running;
    },
  };
}
