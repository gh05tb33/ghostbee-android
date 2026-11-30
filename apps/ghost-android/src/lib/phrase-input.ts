/**
 * Which words of a recovery phrase being typed are wrong. The word still being typed (no space
 * after it yet) is judged too when it can't become a BIP39 word any more (no word starts with
 * it), or when it is the 12th word: a misspelled LAST word used to show no error at all.
 */
import { isBip39Word, suggestWords } from '../crypto/bip39';

export function unknownPhraseWords(
  words: readonly string[],
  typing: boolean,
  total = 12,
): string[] {
  return words.filter((w, i) => {
    if (isBip39Word(w)) return false;
    const inProgress = typing && i === words.length - 1;
    if (!inProgress) return true;
    // Still typing it: wrong only if no word can start with it, or the phrase is complete.
    return words.length >= total || (w.length >= 2 && suggestWords(w, 1).length === 0);
  });
}
