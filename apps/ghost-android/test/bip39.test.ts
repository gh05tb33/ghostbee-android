import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkMnemonic,
  entropyToMnemonic,
  generateGhostPhrase,
  isBip39Word,
  suggestWords,
} from '../src/crypto/bip39';
import { BIP39_ENGLISH } from '../src/crypto/bip39-english';
import vectors from './fixtures/bip39-vectors.json';

const hex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const root = join(__dirname, '..');

describe('BIP39 English wordlist', () => {
  it('is the official file (byte-identical, SHA-256)', () => {
    const file = readFileSync(join(root, 'assets/bip39/english.txt'));
    expect(createHash('sha256').update(file).digest('hex')).toBe(
      '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda',
    );
    expect(BIP39_ENGLISH).toEqual(file.toString('utf8').trim().split('\n'));
  });

  it('has 2048 sorted, unique words with unique 4-letter prefixes', () => {
    expect(BIP39_ENGLISH).toHaveLength(2048);
    expect([...BIP39_ENGLISH].sort()).toEqual(BIP39_ENGLISH);
    expect(new Set(BIP39_ENGLISH.map((w) => w.slice(0, 4))).size).toBe(2048);
    expect(BIP39_ENGLISH[0]).toBe('abandon');
    expect(BIP39_ENGLISH[2047]).toBe('zoo');
  });
});

describe('BIP39 encoding (official Trezor vectors)', () => {
  it.each(vectors.english)('entropy $entropy', ({ entropy, mnemonic }) => {
    expect(entropyToMnemonic(hex(entropy)).join(' ')).toBe(mnemonic);
    const back = checkMnemonic(mnemonic.split(' '));
    expect(back.ok).toBe(true);
    if (back.ok) expect(Buffer.from(back.entropy).toString('hex')).toBe(entropy);
  });

  it('rejects a bad checksum, unknown words and wrong lengths', () => {
    const words =
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon'.split(
        ' ',
      );
    expect(checkMnemonic(words)).toEqual({ ok: false, reason: 'checksum' });
    const typo = vectors.english[0]!.mnemonic.split(' ');
    typo[3] = 'abandn';
    expect(checkMnemonic(typo)).toEqual({ ok: false, reason: 'unknown_word', unknown: [3] });
    expect(checkMnemonic(typo.slice(0, 11))).toEqual({ ok: false, reason: 'length' });
  });

  it('rejects entropy of the wrong size', () => {
    expect(() => entropyToMnemonic(new Uint8Array(15))).toThrow();
    expect(() => entropyToMnemonic(new Uint8Array(17))).toThrow();
  });
});

describe('generateGhostPhrase', () => {
  it('makes 12 checksum-valid words from 16 CSPRNG bytes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const words = generateGhostPhrase((n) =>
        Uint8Array.from(createHash('sha256').update(`seed${i}`).digest().subarray(0, n)),
      );
      expect(words).toHaveLength(12);
      expect(checkMnemonic(words).ok).toBe(true);
      seen.add(words.join(' '));
    }
    expect(seen.size).toBe(50);
  });

  it('asks for exactly 16 bytes and refuses a broken source', () => {
    const asked: number[] = [];
    generateGhostPhrase((n) => {
      asked.push(n);
      return new Uint8Array(n).fill(7);
    });
    expect(asked).toEqual([16]);
    expect(() => generateGhostPhrase((n) => new Uint8Array(n))).toThrow(/zeros/);
    expect(() => generateGhostPhrase(() => new Uint8Array(8).fill(1))).toThrow(/bytes/);
  });

  it('suggests words by prefix', () => {
    expect(suggestWords('ab')).toEqual(['abandon', 'ability', 'able', 'about']);
    expect(suggestWords('a')).toEqual([]);
    expect(isBip39Word('zoo')).toBe(true);
    expect(isBip39Word('zoom')).toBe(false);
  });
});
