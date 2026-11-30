import { describe, expect, it } from 'vitest';
import { ACCENTS, C, contrast } from '../src/ui/theme';

describe('colour tokens', () => {
  it('keep every text colour ≥ 4.5:1 on every surface', () => {
    for (const fg of [C.fg, C.muted, C.dim, C.red])
      for (const bg of [C.bg, C.panel, C.panel2, C.term])
        expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the eye button label readable', () => {
    expect(contrast(C.onRed, C.red)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps both accents readable as text and on accent buttons', () => {
    for (const a of Object.values(ACCENTS)) {
      for (const bg of [C.bg, C.panel, C.panel2, C.term])
        expect(contrast(a.accent, bg), `${a.name} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.on, a.accent), `${a.name} button`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.on, a.pressed), `${a.name} pressed`).toBeGreaterThanOrEqual(4.5);
    }
    // Red stays the semantic alert colour (errors, warnings) in both accents.
    expect(ACCENTS.red.accent).toBe(C.red);
    expect(ACCENTS.green.accent).not.toBe(C.red);
  });
});
