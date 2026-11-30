/**
 * Property / fuzz tests of the recovery phrase and the handle: BIP39 generation and round trip,
 * phrase normalisation (what the proof hashes), the v2 phrase proof against the shared reference
 * and an independent implementation of the runbook text, and the handle rules against the shared
 * zod schema. Deterministic: every "random" input comes from a seeded SHA-256 stream.
 */
import { createHash } from 'node:crypto';
import {
  GHOST_PHRASE_DOMAIN,
  GHOST_RESERVED_HANDLES,
  GhostHandle,
  ghostPhraseProof,
  isReservedGhostHandle,
  normaliseGhostPhrase,
} from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import {
  checkMnemonic,
  entropyToMnemonic,
  GHOST_ENTROPY_BYTES,
  GHOST_PHRASE_WORDS,
  generateGhostPhrase,
} from '../src/crypto/bip39';
import { BIP39_ENGLISH } from '../src/crypto/bip39-english';
import { phraseProofFor, phraseWords } from '../src/crypto/ghost-proto';
import { checkHandle } from '../src/lib/handle';

/** Deterministic byte stream (SHA-256 in counter mode). */
function stream(seed: string) {
  let counter = 0;
  let pool = Buffer.alloc(0);
  const bytes = (n: number): Uint8Array => {
    while (pool.length < n)
      pool = Buffer.concat([pool, createHash('sha256').update(`${seed}:${counter++}`).digest()]);
    const out = Uint8Array.from(pool.subarray(0, n));
    pool = pool.subarray(n);
    return out;
  };
  const int = (max: number) => {
    const b = bytes(4);
    return (((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0) % max;
  };
  const pick = <T>(xs: readonly T[]) => xs[int(xs.length)]!;
  return { bytes, int, pick };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('BIP39 generation (1000 random entropies)', () => {
  const r = stream('bip39-fuzz');
  const cases = Array.from({ length: 1000 }, () => r.bytes(GHOST_ENTROPY_BYTES));

  it('always gives 12 known words with a valid checksum that round-trip to the entropy', () => {
    for (const entropy of cases) {
      const copy = Uint8Array.from(entropy);
      const words = generateGhostPhrase(() => copy);
      expect(words).toHaveLength(GHOST_PHRASE_WORDS);
      for (const w of words) expect(BIP39_ENGLISH).toContain(w);
      const back = checkMnemonic(words);
      expect(back.ok).toBe(true);
      if (back.ok) expect(hex(back.entropy)).toBe(hex(entropy));
      // The same words as the plain encoder, and the CSPRNG buffer is wiped afterwards.
      expect(words).toEqual(entropyToMnemonic(entropy));
      expect(copy.every((b) => b === 0)).toBe(true);
    }
  });

  it('survives the typed-phrase path (upper case, odd spacing) unchanged', () => {
    for (const entropy of cases.slice(0, 200)) {
      const words = entropyToMnemonic(entropy);
      const typed = `  ${words.map((w, i) => (i % 2 ? w.toUpperCase() : w)).join(' \t ')}\n`;
      expect(phraseWords(typed)).toEqual(words);
      expect(checkMnemonic(phraseWords(typed)).ok).toBe(true);
    }
  });

  it('round-trips every entropy size BIP39 allows (16–32 bytes)', () => {
    const s = stream('bip39-sizes');
    for (const n of [16, 20, 24, 28, 32]) {
      for (let i = 0; i < 50; i++) {
        const e = s.bytes(n);
        const words = entropyToMnemonic(e);
        expect(words).toHaveLength((n * 8 + n / 4) / 11);
        const back = checkMnemonic(words);
        expect(back.ok && hex(back.entropy)).toBe(hex(e));
      }
    }
  });

  it('accepts exactly 128 of the 2048 possible last words (4-bit checksum)', () => {
    for (const entropy of cases.slice(0, 12)) {
      const head = entropyToMnemonic(entropy).slice(0, 11);
      const valid = BIP39_ENGLISH.filter((w) => checkMnemonic([...head, w]).ok);
      expect(valid).toHaveLength(128);
    }
  });

  it('catches a wrongly typed word about 15 times in 16 (checksum)', () => {
    let passed = 0;
    const s = stream('bip39-typo');
    for (const entropy of cases) {
      const words = entropyToMnemonic(entropy);
      const i = s.int(11);
      let w = s.pick(BIP39_ENGLISH);
      while (w === words[i]) w = s.pick(BIP39_ENGLISH);
      words[i] = w;
      const c = checkMnemonic(words);
      if (c.ok) passed++;
      else expect(c.reason).toBe('checksum');
    }
    // 1000 × 1/16 ≈ 62.5 expected.
    expect(passed).toBeGreaterThan(30);
    expect(passed).toBeLessThan(100);
  });

  it('refuses the wrong lengths and reports unknown words by position', () => {
    const words = entropyToMnemonic(cases[0]!);
    for (const n of [0, 1, 11, 13, 14, 25, 27])
      expect(checkMnemonic([...words, ...words, ...words].slice(0, n))).toEqual({
        ok: false,
        reason: 'length',
      });
    const typo = [...words];
    typo[0] = 'abandonn';
    typo[7] = 'zo';
    expect(checkMnemonic(typo)).toEqual({ ok: false, reason: 'unknown_word', unknown: [0, 7] });
  });
});

/* ------------------------------------------------------------------ normalisation */

const UNICODE_SPACES = [
  ' ',
  '\t',
  '\n',
  '\r\n',
  ' ', // no-break space
  ' ', // en space
  ' ', // em space
  ' ', // thin space
  ' ', // narrow no-break space
  '　', // ideographic space (CJK keyboards)
  ' ', // line separator
  '﻿', // BOM / zero-width no-break space (JS whitespace)
];

describe('phrase normalisation (the exact text the proof hashes)', () => {
  const r = stream('normalise');
  const phrases = Array.from({ length: 300 }, () => entropyToMnemonic(r.bytes(16)));
  const sep = () => Array.from({ length: 1 + r.int(3) }, () => r.pick(UNICODE_SPACES)).join('');
  const casing = (w: string) => [...w].map((c) => (r.int(2) ? c.toUpperCase() : c)).join('');

  it('folds case, any Unicode whitespace, runs of spaces and leading/trailing space', async () => {
    for (const words of phrases) {
      const canonical = words.join(' ');
      const typed = `${sep()}${words.map(casing).join(sep())}${sep()}`;
      expect(normaliseGhostPhrase(typed)).toBe(canonical);
      expect(phraseWords(typed)).toEqual(words);
    }
    const h = 'night_owl';
    for (const words of phrases.slice(0, 40)) {
      const typed = `${sep()}${words.map(casing).join(sep())}${sep()}`;
      expect(await phraseProofFor(h, typed)).toBe(await phraseProofFor(h, words.join(' ')));
    }
  });

  it('maps full-width letters to ASCII (NFKD), so a CJK keyboard gives the same proof', async () => {
    const words = phrases[0]!;
    const fullWidth = words
      .join(' ')
      .replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x61 + 0xff41));
    expect(fullWidth).not.toBe(words.join(' '));
    expect(phraseWords(fullWidth)).toEqual(words);
    expect(checkMnemonic(phraseWords(fullWidth)).ok).toBe(true);
    expect(await phraseProofFor('owl', fullWidth)).toBe(
      await phraseProofFor('owl', words.join(' ')),
    );
  });

  it('never turns a non-ASCII look-alike into a valid word (Cyrillic, Greek, accents, Turkish I, invisible characters)', async () => {
    const LOOKALIKES: Record<string, string> = {
      a: 'а', // Cyrillic а
      e: 'е', // Cyrillic е
      o: 'о', // Cyrillic о
      p: 'р', // Cyrillic р
      c: 'с', // Cyrillic с
      x: 'х', // Cyrillic х
      i: 'ı', // dotless ı
      n: 'η', // Greek η
    };
    const INSIDE = ['​', '­', '‍', '⁠', '\u0085', '́'];
    let tried = 0;
    for (const words of phrases.slice(0, 100)) {
      const i = r.int(12);
      const w = words[i]!;
      const variants: string[] = [];
      for (const [ascii, look] of Object.entries(LOOKALIKES))
        if (w.includes(ascii)) variants.push(w.replace(ascii, look));
      variants.push(`${w.slice(0, 1)}${r.pick(INSIDE)}${w.slice(1)}`);
      // Turkish capital I with dot: NFKD + lower case gives "i" + U+0307, not "i".
      if (w.includes('i')) variants.push(w.toUpperCase().replace('I', 'İ'));
      // A precomposed accent: NFKD keeps the combining mark.
      if (w.includes('e')) variants.push(w.replace('e', 'é'));
      for (const v of variants) {
        tried++;
        const typed = [...words.slice(0, i), v, ...words.slice(i + 1)].join(' ');
        const check = checkMnemonic(phraseWords(typed));
        expect(check, JSON.stringify(v)).toEqual({
          ok: false,
          reason: 'unknown_word',
          unknown: [i],
        });
      }
    }
    expect(tried).toBeGreaterThan(150);
    // And the proof of a look-alike phrase differs from the real one.
    const words = phrases[1]!;
    const fake = words.join(' ').replace('a', 'а');
    if (fake !== words.join(' '))
      expect(await phraseProofFor('owl', fake)).not.toBe(
        await phraseProofFor('owl', words.join(' ')),
      );
  });

  it('gives no words for an empty or whitespace-only input', () => {
    for (const s of ['', ' ', '\n\t', UNICODE_SPACES.join('')]) expect(phraseWords(s)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ phrase proof v2 */

/** The runbook text, implemented without the shared package (node:crypto). */
function specProof(handle: string, phrase: string): string {
  const words = phrase.normalize('NFKD').toLowerCase().trim().split(/\s+/u).filter(Boolean);
  return createHash('sha256')
    .update(`roambee-ghost-v2${handle.trim().toLowerCase()}\n${words.join(' ')}`, 'utf8')
    .digest('hex');
}

const HANDLE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789_-';

describe('phrase proof v2 (random handles and phrases)', () => {
  const r = stream('proof');
  const randomHandle = () =>
    Array.from({ length: 3 + r.int(22) }, () => r.pick([...HANDLE_CHARS])).join('');

  it('is the shared reference and matches the runbook formula for 300 random pairs', async () => {
    expect(GHOST_PHRASE_DOMAIN).toBe('roambee-ghost-v2');
    for (let i = 0; i < 300; i++) {
      const handle = randomHandle();
      const phrase = entropyToMnemonic(r.bytes(16)).join(' ');
      const p = await phraseProofFor(handle, phrase);
      expect(p).toMatch(/^[0-9a-f]{64}$/);
      expect(p).toBe(await ghostPhraseProof(handle, phrase));
      expect(p).toBe(specProof(handle, phrase));
    }
  });

  it('uses the handle exactly as the app sends it (checkHandle value), whatever was typed', async () => {
    for (let i = 0; i < 100; i++) {
      const h = randomHandle();
      const typed = `  ${[...h].map((c) => (r.int(2) ? c.toUpperCase() : c)).join('')} `;
      const phrase = entropyToMnemonic(r.bytes(16)).join(' ');
      expect(checkHandle(typed).value).toBe(h);
      expect(await phraseProofFor(typed, phrase)).toBe(await phraseProofFor(h, phrase));
    }
  });

  it('changes with every handle and every phrase (no collisions in 500 pairs)', async () => {
    const seen = new Set<string>();
    const phrase = entropyToMnemonic(r.bytes(16)).join(' ');
    const handles = new Set<string>();
    while (handles.size < 250) handles.add(randomHandle());
    for (const h of handles) seen.add(await phraseProofFor(h, phrase));
    for (let i = 0; i < 250; i++)
      seen.add(await phraseProofFor('owl', entropyToMnemonic(r.bytes(16)).join(' ')));
    expect(seen.size).toBe(500);
  });

  it('cannot be confused by moving characters between the handle and the phrase', async () => {
    // "ab" + "\n" + "c d" vs "a" + "\n" + "bc d": the newline separator keeps them apart.
    expect(await phraseProofFor('abc', 'zoo')).not.toBe(await phraseProofFor('ab', 'czoo'));
    expect(await phraseProofFor('owl', 'zoo zoo')).not.toBe(await phraseProofFor('owl', 'zoozoo'));
  });
});

/* ------------------------------------------------------------------ handles */

describe('handle validation', () => {
  it.each([
    ['ab', false, ['short']],
    ['abc', true, []],
    ['a'.repeat(24), true, []],
    ['a'.repeat(25), false, ['long']],
    [' abc ', true, []],
    ['  ab  ', false, ['short']],
    ['ABC', true, []],
    ['A'.repeat(24), true, []],
    ['___', true, []],
    ['---', true, []],
    ['a-b_c-9', true, []],
    ['abé', false, ['chars']],
    ['жук', false, ['chars']],
    ['owl🙂', false, ['chars']],
    ['🙂', false, ['short', 'chars']],
    ['ab cd', false, ['chars']],
    ['ab cd', false, ['chars']],
    ['ａｂｃ', false, ['chars']],
    ['a.b', false, ['chars']],
    ['a@b', false, ['chars']],
    ['GhostBee', false, ['reserved']],
    ['ROOT', false, ['reserved']],
    [' Support ', false, ['reserved']],
  ] as const)('%j → ok %s, issues %j', (input, ok, issues) => {
    const c = checkHandle(input);
    expect(c.ok).toBe(ok);
    expect(c.issues).toEqual(issues);
  });

  it('refuses every reserved handle in any case', () => {
    for (const h of GHOST_RESERVED_HANDLES) {
      expect(checkHandle(h).issues).toEqual(['reserved']);
      expect(checkHandle(h.toUpperCase()).issues).toEqual(['reserved']);
      expect(checkHandle(` ${h} `).ok).toBe(false);
    }
  });

  it('agrees with the API schema (GhostHandle + reserved list) on 3000 random inputs', () => {
    const r = stream('handles');
    const ALPHABET = [
      ...'abcdefghijklmnopqrstuvwxyz',
      ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      ...'0123456789',
      '_',
      '-',
      ' ',
      '.',
      '@',
      ' ',
      'é',
      'ж',
      'ı',
      'İ', // İ
      'K', // Kelvin sign: lower-cases to ASCII "k"
      'ａ',
      '🙂',
      '​',
    ];
    const reserved = [...GHOST_RESERVED_HANDLES];
    for (let i = 0; i < 3000; i++) {
      const input =
        i % 10 === 0
          ? r.pick(reserved).toUpperCase()
          : Array.from({ length: r.int(28) }, () => r.pick(ALPHABET)).join('');
      const c = checkHandle(input);
      const z = GhostHandle.safeParse(input);
      const serverOk = z.success && !isReservedGhostHandle(z.data);
      expect(c.ok, JSON.stringify(input)).toBe(serverOk);
      expect(c.issues.length === 0, JSON.stringify(input)).toBe(c.ok);
      if (z.success) expect(c.value).toBe(z.data);
    }
  });

  it('turns the Kelvin sign into an ASCII k, exactly like the server', () => {
    const c = checkHandle('Kelvin');
    expect(c).toMatchObject({ ok: true, value: 'kelvin' });
    expect(GhostHandle.parse('Kelvin')).toBe('kelvin');
  });
});
