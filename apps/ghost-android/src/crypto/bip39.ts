/**
 * BIP39 (English) mnemonic encoding for the Ghost recovery phrase: 128 bits of entropy from the
 * phone's CSPRNG → 12 words with the 4-bit SHA-256 checksum (ADR 0135 §2). Only entropy ↔ words;
 * Ghost never derives a seed or keys from the phrase (the server only ever sees the phrase proof).
 * Verified against the official Trezor test vectors (test/bip39.test.ts).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { BIP39_ENGLISH } from './bip39-english';

const INDEX: ReadonlyMap<string, number> = new Map(BIP39_ENGLISH.map((w, i) => [w, i]));

/** Bits of entropy of a Ghost phrase (12 words). */
export const GHOST_ENTROPY_BYTES = 16;
export const GHOST_PHRASE_WORDS = 12;

function bitsOf(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(2).padStart(8, '0');
  return s;
}

/** Entropy (16, 20, 24, 28 or 32 bytes) → words. */
export function entropyToMnemonic(entropy: Uint8Array): string[] {
  if (entropy.length < 16 || entropy.length > 32 || entropy.length % 4 !== 0)
    throw new Error('BIP39 entropy must be 16–32 bytes, a multiple of 4');
  const checksumBits = (entropy.length * 8) / 32;
  const bits = bitsOf(entropy) + bitsOf(sha256(entropy)).slice(0, checksumBits);
  const words: string[] = [];
  for (let i = 0; i < bits.length; i += 11) {
    words.push(BIP39_ENGLISH[Number.parseInt(bits.slice(i, i + 11), 2)]!);
  }
  return words;
}

export type MnemonicCheck =
  | { ok: true; entropy: Uint8Array }
  | { ok: false; reason: 'length' | 'unknown_word' | 'checksum'; unknown?: number[] };

/** Words (already normalised, lower case) → entropy, or why they are not a valid phrase. */
export function checkMnemonic(words: readonly string[]): MnemonicCheck {
  if (words.length < 12 || words.length > 24 || words.length % 3 !== 0)
    return { ok: false, reason: 'length' };
  const unknown = words.flatMap((w, i) => (INDEX.has(w) ? [] : [i]));
  if (unknown.length) return { ok: false, reason: 'unknown_word', unknown };
  const bits = words.map((w) => INDEX.get(w)!.toString(2).padStart(11, '0')).join('');
  const checksumBits = bits.length / 33;
  const entropyBits = bits.slice(0, bits.length - checksumBits);
  const entropy = new Uint8Array(entropyBits.length / 8);
  for (let i = 0; i < entropy.length; i++) {
    entropy[i] = Number.parseInt(entropyBits.slice(i * 8, i * 8 + 8), 2);
  }
  const expected = bitsOf(sha256(entropy)).slice(0, checksumBits);
  if (expected !== bits.slice(bits.length - checksumBits)) return { ok: false, reason: 'checksum' };
  return { ok: true, entropy };
}

/** A fresh 12-word phrase from `randomBytes` (expo-crypto getRandomBytes: SecureRandom). */
export function generateGhostPhrase(randomBytes: (n: number) => Uint8Array): string[] {
  const entropy = randomBytes(GHOST_ENTROPY_BYTES);
  if (!(entropy instanceof Uint8Array) || entropy.length !== GHOST_ENTROPY_BYTES)
    throw new Error('CSPRNG returned the wrong number of bytes');
  // A CSPRNG never returns all zero bytes in practice; treat it as a broken source.
  if (entropy.every((b) => b === 0)) throw new Error('CSPRNG returned zeros');
  const words = entropyToMnemonic(entropy);
  entropy.fill(0);
  return words;
}

/** True when `w` is in the wordlist (live hints while typing a phrase). */
export const isBip39Word = (w: string) => INDEX.has(w);

/** Up to `max` wordlist entries starting with `prefix` (autocomplete while restoring). */
export function suggestWords(prefix: string, max = 4): string[] {
  const p = prefix.trim().toLowerCase();
  if (p.length < 2) return [];
  const out: string[] = [];
  for (const w of BIP39_ENGLISH) {
    if (w.startsWith(p)) {
      out.push(w);
      if (out.length >= max) break;
    }
  }
  return out;
}
