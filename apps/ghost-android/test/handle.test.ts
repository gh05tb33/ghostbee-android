import { GHOST_HANDLE_RE } from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { checkHandle } from '../src/lib/handle';

describe('checkHandle', () => {
  it.each([
    ['abc', true, []],
    ['  Night_Owl-42 ', true, []],
    ['a'.repeat(24), true, []],
    ['ab', false, ['short']],
    ['', false, ['short']],
    ['a'.repeat(25), false, ['long']],
    ['nö', false, ['short', 'chars']],
    ['night owl', false, ['chars']],
    ['a.b.c', false, ['chars']],
    ['support', false, ['reserved']],
    ['Admin', false, ['reserved']],
  ] as const)('%j → ok %s %j', (input, ok, issues) => {
    const r = checkHandle(input);
    expect(r.ok).toBe(ok);
    expect(r.issues).toEqual(issues);
    if (ok) expect(GHOST_HANDLE_RE.test(r.value)).toBe(true);
  });

  it('sends the trimmed lower-case value', () => {
    expect(checkHandle(' Ghost_Rider ').value).toBe('ghost_rider');
  });
});
