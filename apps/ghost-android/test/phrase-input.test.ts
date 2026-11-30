/** Recovery phrase typing (lib/phrase-input.ts): a misspelled last word is flagged too. */
import { describe, expect, it } from 'vitest';
import { unknownPhraseWords } from '../src/lib/phrase-input';

const W11 = 'abandon ability able about above absent absorb abstract absurd abuse access'.split(
  ' ',
);

describe('unknownPhraseWords', () => {
  it('flags finished unknown words, not a word still being typed that can still become one', () => {
    expect(unknownPhraseWords(['abandon', 'xyzzy', 'abi'], true)).toEqual(['xyzzy']);
    expect(unknownPhraseWords(['abandon', 'abi'], false)).toEqual(['abi']);
  });
  it('flags a word being typed that no BIP39 word starts with', () => {
    expect(unknownPhraseWords(['abandon', 'abx'], true)).toEqual(['abx']);
    expect(unknownPhraseWords(['abandon', 'a'], true)).toEqual([]);
  });
  it('flags a misspelled 12th word without a trailing space', () => {
    expect(unknownPhraseWords([...W11, 'actres'], true)).toEqual(['actres']);
    expect(unknownPhraseWords([...W11, 'actress'], true)).toEqual([]);
  });
});
