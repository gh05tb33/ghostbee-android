/**
 * System Back (state/nav.tsx): pops the in-app stack and leaves the app only on the root screen.
 * The native side (Android 13–15 back callback) is in plugins/with-ghost-hardening.js.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ BackHandler: { addEventListener: () => ({ remove() {} }) } }));
const { backOf } = await import('../src/state/nav');

describe('backOf', () => {
  it('pops one screen at a time down to the root', () => {
    const stack = [
      { name: 'tabs', tab: 'plans' },
      { name: 'destination', id: 'c:es' },
      { name: 'checkout', destinationId: 'c:es', planId: 'p' },
    ] as const;
    const one = backOf([...stack])!;
    expect(one.map((r) => r.name)).toEqual(['tabs', 'destination']);
    expect(backOf(one)!.map((r) => r.name)).toEqual(['tabs']);
    expect(backOf(backOf(one)!)).toBeNull();
  });
  it('is null on Welcome and on a reset stack (Back leaves the app there)', () => {
    expect(backOf([{ name: 'welcome' }])).toBeNull();
    expect(backOf([{ name: 'tabs', tab: 'account' }])).toBeNull();
  });
  it('never mutates the stack', () => {
    const s = [{ name: 'welcome' as const }, { name: 'restore' as const }];
    backOf(s);
    expect(s).toHaveLength(2);
  });
});
