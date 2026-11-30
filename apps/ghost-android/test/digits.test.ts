/**
 * One digit system per label, as Android's ICU formats (it differs from Node's):
 * - Hermes ignores the `-u-nu-latn` tag extension, so the registry numbering is also passed as
 *   the `numberingSystem` option (Bengali prices in Latin digits);
 * - Android formats `ar` with Arabic-Indic digits: interpolated counts go through the same
 *   formatter as amounts, so "٣ أيام · ‎١٠٫٩٠ US$" never mixes in a Latin "3".
 * Intl.NumberFormat is wrapped here to behave like Android + Hermes.
 */
import { describe, expect, it, vi } from 'vitest';

const RealNF = Intl.NumberFormat;
const ARABIC = '٠١٢٣٤٥٦٧٨٩';
const BENGALI = '০১২৩৪৫৬৭৮৯';
const calls: { tag: string; o?: Intl.NumberFormatOptions }[] = [];
// "Android + Hermes": ar → Arabic-Indic, bn → Bengali digits unless the OPTION says latn (the tag
// extension is ignored).
function AndroidNF(this: unknown, tag: string, o?: Intl.NumberFormatOptions) {
  calls.push({ tag, o });
  const base = tag.replace(/-u-nu-[a-z]+/, '');
  const f = new RealNF(base, { ...o, numberingSystem: 'latn' });
  const map = (s: string) =>
    o?.numberingSystem === 'latn'
      ? s
      : base.startsWith('ar')
        ? s.replace(/\d/g, (d) => ARABIC[Number(d)]!)
        : base.startsWith('bn')
          ? s.replace(/\d/g, (d) => BENGALI[Number(d)]!)
          : s;
  return {
    format: (n: number) => map(f.format(n)),
    formatToParts: (n: number) => f.formatToParts(n).map((p) => ({ ...p, value: map(p.value) })),
    resolvedOptions: () => f.resolvedOptions(),
  };
}
vi.stubGlobal('Intl', { ...Intl, NumberFormat: AndroidNF });

const { createAppI18n, formatCount } = await import('../src/lib/i18n-core');
const { money, days } = await import('../src/lib/format');

describe('digits on Android / Hermes', () => {
  it('Bengali amounts and counts use Latin digits (numberingSystem option)', () => {
    expect(money(1290, 'EUR', 'bn')).not.toMatch(/[০-৯]/);
    expect(formatCount(12, 'bn')).toBe('12');
    expect(calls.some((c) => c.tag.startsWith('bn') && c.o?.numberingSystem === 'latn')).toBe(true);
  });

  it('Arabic counts in a label use the same digits as the amounts', () => {
    const t = createAppI18n('ar').t;
    const label = days(3, t);
    expect(label).toContain('٣');
    expect(label).not.toMatch(/[0-9]/);
    expect(money(1090, 'USD', 'ar')).not.toMatch(/[0-9]/);
  });

  it('plural selection still uses the raw count', () => {
    const t = createAppI18n('ru').t;
    expect(days(1, t)).not.toBe(days(5, t));
    expect(days(2, t)).not.toBe(days(5, t));
  });

  it('strings are not touched (handles, order numbers)', () => {
    const t = createAppI18n('ar').t;
    expect(t('renewal.sameEsim', { number: 'DEMO-100401' })).toContain('DEMO-100401');
  });
});

describe('RTL bidi islands', () => {
  it('Arabic amounts and data sizes are first-strong isolates; LTR locales are untouched', async () => {
    const { dataAmount } = await import('../src/lib/format');
    const ar = createAppI18n('ar').t;
    for (const s of [
      money(1090, 'USD', 'ar'),
      dataAmount(1024, 'ar', ar),
      dataAmount(500, 'ar', ar),
    ]) {
      expect(s.startsWith('⁨')).toBe(true);
      expect(s.endsWith('⁩')).toBe(true);
    }
    expect(money(1290, 'EUR', 'de')).not.toMatch(/[\u2066-\u2069]/);
    expect(dataAmount(1024, 'en', createAppI18n('en').t)).not.toMatch(/[⁦-⁩]/);
  });
});
