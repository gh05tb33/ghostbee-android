/**
 * The time-sliced proof-of-work solver (src/crypto/ghost-proto.ts) against the shared reference
 * `solveGhostPow`:
 * random fixtures, digit boundaries, the maxnumber edges, cancellation, slicing on a simulated
 * clock and malformed challenges.
 */
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { GhostPow, GhostPowChallenge, solveGhostPow } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { PowAborted, type SolveOptions, solvePow } from '../src/crypto/ghost-proto';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const noYield = () => Promise.resolve();
const SIG = 'ab'.repeat(32);

function fixture(salt: string, n: number, maxnumber: number) {
  return {
    algorithm: 'SHA-256' as const,
    challenge: sha(salt + String(n)),
    maxnumber,
    salt,
    signature: SIG,
  };
}

/** Deterministic integers. */
function ints(seed: string) {
  let i = 0;
  return (max: number) => Number.parseInt(sha(`${seed}:${i++}`).slice(0, 12), 16) % max;
}

describe('solver correctness', () => {
  it('finds the same number as the shared reference on 25 random challenges', async () => {
    const rnd = ints('pow-fixtures');
    for (let k = 0; k < 25; k++) {
      const max = 100 + rnd(4000);
      const n = rnd(max + 1);
      const salt = `${sha(`salt${k}`).slice(0, 24)}?expires=1764417600&action=signup`;
      const c = fixture(salt, n, max);
      const app = await solvePow(c, { yieldFn: noYield });
      expect(app?.number).toBe(n);
      expect(app).toEqual(await solveGhostPow(c));
      expect(GhostPow.parse(app)).toEqual(app);
    }
  });

  it('writes the decimal digits right at every length boundary', async () => {
    const salt = 'digits?expires=1764417600&action=signin';
    for (const n of [
      0, 1, 9, 10, 11, 99, 100, 101, 999, 1000, 1023, 1024, 1025, 2047, 2048, 9999, 10_000,
    ]) {
      const sol = await solvePow(fixture(salt, n, 10_000), { yieldFn: noYield });
      expect(sol?.number, String(n)).toBe(n);
    }
  });

  it('finds a solution at 0 and at exactly maxnumber, and none just past it', async () => {
    const salt = 'edge?expires=1764417600&action=signup';
    expect((await solvePow(fixture(salt, 0, 1), { yieldFn: noYield }))?.number).toBe(0);
    expect((await solvePow(fixture(salt, 1, 1), { yieldFn: noYield }))?.number).toBe(1);
    expect((await solvePow(fixture(salt, 3000, 3000), { yieldFn: noYield }))?.number).toBe(3000);
    expect(await solvePow(fixture(salt, 3001, 3000), { yieldFn: noYield })).toBeNull();
    expect(await solveGhostPow(fixture(salt, 3001, 3000))).toBeNull();
  });

  it('hashes the salt as UTF-8 exactly like the reference (non-ASCII salt)', async () => {
    const salt = 'süß-€-🙂-ж?expires=1764417600&action=signup';
    const c = fixture(salt, 1234, 2000);
    expect((await solvePow(c, { yieldFn: noYield }))?.number).toBe(1234);
    expect((await solveGhostPow(c))?.number).toBe(1234);
  });

  it('handles the longest salt the schema allows (200 characters)', async () => {
    const salt =
      `${'f'.repeat(160)}?expires=1764417600&action=checkout&acct=0123456789abcdef`.slice(0, 200);
    expect(salt).toHaveLength(200);
    const c = fixture(salt, 777, 1000);
    expect(
      GhostPowChallenge.safeParse({
        ...c,
        expiresAt: '2026-11-29T12:10:00.000Z',
        action: 'checkout',
      }).success,
    ).toBe(true);
    expect((await solvePow(c, { yieldFn: noYield }))?.number).toBe(777);
  });
});

/* ------------------------------------------------------------------ slicing + cancellation */

/**
 * A simulated device: hashing 1024 candidates costs `costPer1024` ms of the fake clock, a yield
 * costs `yieldCost`. The solver reads the clock once per 1024 candidates and once after a yield,
 * so each clock read after the first one in a slice stands for 1024 hashes of work.
 */
function simulatedDevice(costPer1024: number, yieldCost = 1) {
  let t = 0;
  let afterYield = true;
  const yields: number[] = [];
  const opts: Required<Pick<SolveOptions, 'now' | 'yieldFn'>> = {
    now: () => {
      if (afterYield) afterYield = false;
      else t += costPer1024;
      return t;
    },
    yieldFn: async () => {
      yields.push(t);
      t += yieldCost;
      afterYield = true;
    },
  };
  /** Work time between two yields (the slices), ms. */
  const slices = () => yields.map((y, i) => y - (i === 0 ? 0 : yields[i - 1]! + yieldCost));
  return {
    opts,
    yields,
    slices,
    get t() {
      return t;
    },
  };
}

describe('time slicing on a simulated clock', () => {
  // The solution is near the end of a 200k space: ~195 checks of 1024 hashes.
  const big = fixture('slice?expires=1764417600&action=signup', 199_000, 200_000);

  it.each([
    [0.5, 40],
    [2, 40],
    [5, 40],
    [10, 20],
  ])('1024 hashes cost %s ms: every slice stays ≤ ~60 ms (sliceMs %s)', async (cost, sliceMs) => {
    const dev = simulatedDevice(cost);
    const sol = await solvePow(big, { ...dev.opts, sliceMs });
    expect(sol?.number).toBe(199_000);
    const s = dev.slices();
    // ~194 clock reads of 1024 hashes each: one yield per full slice.
    expect(s.length).toBeGreaterThanOrEqual(Math.floor((194 * cost) / (sliceMs + cost)));
    expect(s.length).toBeGreaterThan(1);
    expect(Math.max(...s)).toBeLessThanOrEqual(Math.max(sliceMs, 0) + cost);
    expect(Math.max(...s)).toBeLessThanOrEqual(60);
    // It keeps yielding to the end (no long tail without a yield).
    expect(dev.t - dev.yields.at(-1)!).toBeLessThanOrEqual(sliceMs + cost + 1);
  });

  it('clamps a tiny sliceMs to 5 ms instead of yielding after every 1024 hashes', async () => {
    const dev = simulatedDevice(1);
    await solvePow(big, { ...dev.opts, sliceMs: 0 });
    expect(Math.min(...dev.slices())).toBeGreaterThanOrEqual(5);
  });

  it('reports progress that only grows, stays in [0, 1] and ends at 1', async () => {
    const dev = simulatedDevice(5);
    const progress: number[] = [];
    await solvePow(big, { ...dev.opts, onProgress: (f) => progress.push(f) });
    expect(progress.at(-1)).toBe(1);
    for (let i = 1; i < progress.length; i++)
      expect(progress[i]!).toBeGreaterThan(progress[i - 1]!);
    expect(progress.every((f) => f >= 0 && f <= 1)).toBe(true);
  });

  it('cancels mid-run at the next yield and does no work after it', async () => {
    const ctrl = new AbortController();
    const dev = simulatedDevice(5);
    let yields = 0;
    let readsAfterAbort = 0;
    const p = solvePow(big, {
      sliceMs: 20,
      signal: ctrl.signal,
      now: () => {
        if (ctrl.signal.aborted) readsAfterAbort++;
        return dev.opts.now();
      },
      yieldFn: async () => {
        await dev.opts.yieldFn();
        if (++yields === 3) ctrl.abort();
      },
    });
    await expect(p).rejects.toBeInstanceOf(PowAborted);
    expect(yields).toBe(3);
    expect(readsAfterAbort).toBe(0);
  });

  it('a signal aborted before the start stops at the first yield', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const dev = simulatedDevice(5);
    await expect(solvePow(big, { ...dev.opts, signal: ctrl.signal })).rejects.toBeInstanceOf(
      PowAborted,
    );
    expect(dev.yields).toHaveLength(1);
  });

  it('the real macrotask yield lets a timer run while it solves', async () => {
    let ticks = 0;
    const id = setInterval(() => ticks++, 1);
    try {
      await solvePow(fixture('real?expires=1764417600&action=signup', 150_000, 150_000), {
        sliceMs: 5,
      });
    } finally {
      clearInterval(id);
    }
    expect(ticks).toBeGreaterThan(0);
  });
});

describe('malformed challenges', () => {
  const ok = fixture('bad?expires=1764417600&action=signup', 5, 100);

  it('refuses another algorithm', async () => {
    await expect(
      solvePow({ ...ok, algorithm: 'SHA-1' as never }, { yieldFn: noYield }),
    ).rejects.toThrow(/unsupported/);
  });

  it('throws on a challenge that is not hex', async () => {
    await expect(
      solvePow({ ...ok, challenge: 'zz'.repeat(32) }, { yieldFn: noYield }),
    ).rejects.toThrow();
    await expect(solvePow({ ...ok, challenge: 'abc' }, { yieldFn: noYield })).rejects.toThrow();
  });

  it('returns null (no crash, no endless loop) for a short hash, zero or negative maxnumber', async () => {
    expect(
      await solvePow({ ...ok, challenge: ok.challenge.slice(0, 62) }, { yieldFn: noYield }),
    ).toBeNull();
    expect(await solvePow({ ...ok, maxnumber: -1 }, { yieldFn: noYield })).toBeNull();
    expect(await solvePow({ ...ok, maxnumber: Number.NaN }, { yieldFn: noYield })).toBeNull();
  });

  it('the schema the app parses refuses what the solver must never see', () => {
    const full = { ...ok, expiresAt: '2026-11-29T12:10:00.000Z', action: 'signup' };
    expect(GhostPowChallenge.safeParse(full).success).toBe(true);
    for (const bad of [
      { challenge: ok.challenge.toUpperCase() },
      { challenge: ok.challenge.slice(2) },
      { maxnumber: 0 },
      { maxnumber: 1.5 },
      { maxnumber: Number.POSITIVE_INFINITY },
      { algorithm: 'SHA-1' },
      { salt: 'x'.repeat(201) },
      { action: 'delete' },
    ])
      expect(GhostPowChallenge.safeParse({ ...full, ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      );
    // The answer the app sends is in the API's number range.
    expect(GhostPow.safeParse({ ...ok, number: 100_000_001 }).success).toBe(false);
  });
});
