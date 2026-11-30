/**
 * The Ghost client protocol (docs/runbooks/ghost.md §3).
 *
 * - Phrase proof: always the shared reference `ghostPhraseProof` (never re-implemented here), so a
 *   protocol change (v2 binds the proof to the handle) reaches the app with the shared package.
 *   On Hermes it runs on the SHA-256 `crypto.subtle.digest` from platform/webcrypto.ts.
 * - Proof-of-work: the same search as the shared `solveGhostPow`, but synchronous SHA-256 in
 *   chunks that yield to the event loop between them: the shared reference awaits one WebCrypto
 *   digest per candidate, which on Hermes is a microtask loop that would freeze progress and the
 *   Cancel button for the whole search. test/ghost-proto.test.ts checks both give the same answer.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  type GhostPow,
  type GhostPowChallenge,
  ghostPhraseProof,
  normaliseGhostPhrase,
} from '@ghostbee/shared/ghost';

/** Words of a typed phrase, normalised exactly like the proof (shared `normaliseGhostPhrase`). */
export const phraseWords = (phrase: string): string[] => {
  const n = normaliseGhostPhrase(phrase);
  return n ? n.split(' ') : [];
};

/** The proof sent instead of the phrase (v2: bound to the handle), via the shared reference. */
export const phraseProofFor = (handle: string, phrase: string): Promise<string> =>
  ghostPhraseProof(handle, phrase);

export class PowAborted extends Error {
  constructor() {
    super('proof-of-work aborted');
    this.name = 'PowAborted';
  }
}

export interface SolveOptions {
  /** Work time between two yields to the event loop, ms (keeps progress and Cancel responsive). */
  sliceMs?: number;
  /** 0…1: share of the search space done (the answer is found halfway on average). */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** How to yield; default a macrotask (`setTimeout(0)`), tests pass a no-op. */
  yieldFn?: () => Promise<void>;
  /** Clock (tests). */
  now?: () => number;
}

const macrotask = () => new Promise<void>((r) => setTimeout(r, 0));

/** Writes the decimal digits of `n` at `buf[at…]`; returns the end offset. */
function writeDigits(buf: Uint8Array, at: number, n: number): number {
  if (n === 0) {
    buf[at] = 48;
    return at + 1;
  }
  let len = 0;
  for (let x = n; x > 0; x = Math.floor(x / 10)) len++;
  for (let i = at + len - 1, x = n; i >= at; i--, x = Math.floor(x / 10)) buf[i] = 48 + (x % 10);
  return at + len;
}

/**
 * Finds `n` in [0, maxnumber] with `hex(SHA-256(UTF-8(salt + String(n)))) === challenge` (the
 * search of the shared `solveGhostPow`), in time slices so React keeps rendering between them.
 * Null when there is no solution (a broken challenge).
 */
export async function solvePow(
  c: Pick<GhostPowChallenge, 'algorithm' | 'challenge' | 'maxnumber' | 'salt' | 'signature'>,
  opts: SolveOptions = {},
): Promise<GhostPow | null> {
  if (c.algorithm !== 'SHA-256') throw new Error(`unsupported pow algorithm ${c.algorithm}`);
  const target = hexToBytes(c.challenge);
  const salt = utf8ToBytes(c.salt);
  const buf = new Uint8Array(salt.length + 16);
  buf.set(salt);
  const sliceMs = Math.max(5, opts.sliceMs ?? 40);
  const yieldFn = opts.yieldFn ?? macrotask;
  const now = opts.now ?? Date.now;
  let sliceStart = now();
  for (let n = 0; n <= c.maxnumber; n++) {
    const end = writeDigits(buf, salt.length, n);
    const h = sha256(buf.subarray(0, end));
    if (h[0] === target[0] && equal(h, target)) {
      opts.onProgress?.(1);
      return {
        algorithm: c.algorithm,
        challenge: c.challenge,
        number: n,
        salt: c.salt,
        signature: c.signature,
      };
    }
    if ((n & 1023) === 1023 && now() - sliceStart >= sliceMs) {
      opts.onProgress?.(n / c.maxnumber);
      await yieldFn();
      if (opts.signal?.aborted) throw new PowAborted();
      sliceStart = now();
    }
  }
  return null;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
