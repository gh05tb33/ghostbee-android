import { ghostPhraseProof, solveGhostPow } from '@ghostbee/shared/ghost';
import { describe, expect, it, vi } from 'vitest';
import { PowAborted, phraseProofFor, phraseWords, solvePow } from '../src/crypto/ghost-proto';
import { digestSha256, installSubtleDigest } from '../src/platform/webcrypto';
import fixture from './fixtures/pow-challenge.json';

const VECTOR_PHRASE =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const noYield = () => Promise.resolve();

describe('phrase proof v2 (shared reference, docs/runbooks/ghost.md §3)', () => {
  it('matches the runbook test vector (bound to the handle)', async () => {
    expect(await phraseProofFor('night_owl', VECTOR_PHRASE)).toBe(
      'e949af5277ca2dae4c4faf94d5b21146c999985f1e229af7e5b40ff2529c1ad0',
    );
    expect(await phraseProofFor(' Night_Owl ', `  ${VECTOR_PHRASE.toUpperCase()}  `)).toBe(
      'e949af5277ca2dae4c4faf94d5b21146c999985f1e229af7e5b40ff2529c1ad0',
    );
  });

  it('is the shared ghostPhraseProof and differs per handle', async () => {
    expect(await phraseProofFor('owl', VECTOR_PHRASE)).toBe(
      await ghostPhraseProof('owl', VECTOR_PHRASE),
    );
    expect(await phraseProofFor('owl', VECTOR_PHRASE)).not.toBe(
      await phraseProofFor('night_owl', VECTOR_PHRASE),
    );
  });

  it('is 64 lowercase hex characters and never contains the words', async () => {
    const p = await phraseProofFor('owl', VECTOR_PHRASE);
    expect(p).toMatch(/^[0-9a-f]{64}$/);
    expect(p).not.toContain('abandon');
  });

  it('runs on the Hermes digest shim exactly like WebCrypto', async () => {
    const real = globalThis.crypto.subtle.digest;
    const shimmed = Object.create(globalThis.crypto.subtle) as SubtleCrypto;
    Object.defineProperty(shimmed, 'digest', { value: digestSha256 });
    const spy = vi.spyOn(globalThis.crypto, 'subtle', 'get').mockReturnValue(shimmed);
    try {
      expect(await phraseProofFor('night_owl', VECTOR_PHRASE)).toBe(
        'e949af5277ca2dae4c4faf94d5b21146c999985f1e229af7e5b40ff2529c1ad0',
      );
    } finally {
      spy.mockRestore();
    }
    expect(globalThis.crypto.subtle.digest).toBe(real);
  });

  it('splits typed phrases like the proof normalises them', () => {
    expect(phraseWords(`  ABANDON abandon\tabout\n `)).toEqual(['abandon', 'abandon', 'about']);
    expect(phraseWords('   ')).toEqual([]);
  });
});

describe('crypto.subtle.digest for Hermes', () => {
  it('gives the same SHA-256 as WebCrypto and refuses other algorithms', async () => {
    const data = new TextEncoder().encode('roambee-ghost');
    const a = new Uint8Array(await digestSha256('SHA-256', data));
    const b = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    expect(a).toEqual(b);
    await expect(digestSha256('SHA-1', data)).rejects.toThrow();
  });

  it('installs only when missing', () => {
    const target: { crypto?: { subtle?: { digest?: unknown } } } = {};
    installSubtleDigest(target as never);
    expect(target.crypto?.subtle?.digest).toBe(digestSha256);
    const own = () => 0;
    const t2 = { crypto: { subtle: { digest: own } } };
    installSubtleDigest(t2 as never);
    expect(t2.crypto.subtle.digest).toBe(own);
  });
});

describe('proof-of-work solver', () => {
  const challenge = {
    algorithm: 'SHA-256' as const,
    challenge: fixture.challenge,
    maxnumber: fixture.maxnumber,
    salt: fixture.salt,
    signature: fixture.signature,
  };

  it('finds the fixture number, like the shared reference solver', async () => {
    const sol = await solvePow(challenge, { yieldFn: noYield });
    expect(sol).toEqual({
      algorithm: 'SHA-256',
      challenge: fixture.challenge,
      number: fixture.expectedNumber,
      salt: fixture.salt,
      signature: fixture.signature,
    });
    expect(await solveGhostPow(challenge)).toEqual(sol);
  }, 60_000);

  it('yields in time slices and reports progress up to 1', async () => {
    const yieldFn = vi.fn(noYield);
    const progress: number[] = [];
    // A fake clock that advances 1 ms per call: one yield per ~sliceMs checks of 1024 hashes.
    let t = 0;
    await solvePow(challenge, {
      sliceMs: 5,
      now: () => t++,
      yieldFn,
      onProgress: (f) => progress.push(f),
    });
    expect(yieldFn).toHaveBeenCalled();
    expect(yieldFn.mock.calls.length).toBeLessThanOrEqual(Math.ceil(fixture.expectedNumber / 1024));
    expect(progress.at(-1)).toBe(1);
    expect(
      progress.slice(0, -1).every((f, i, a) => f > 0 && f < 1 && (i === 0 || f > a[i - 1]!)),
    ).toBe(true);
  });

  it('can be aborted between slices (Cancel)', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    let t = 0;
    const now = () => (t += 100);
    await expect(
      solvePow(challenge, { sliceMs: 5, now, yieldFn: noYield, signal: ctrl.signal }),
    ).rejects.toBeInstanceOf(PowAborted);
  });

  it('returns null when there is no solution in range', async () => {
    expect(await solvePow({ ...challenge, maxnumber: 1000 }, { yieldFn: noYield })).toBeNull();
  });
});
