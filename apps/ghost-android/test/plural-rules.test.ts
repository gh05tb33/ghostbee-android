/**
 * The PluralRules polyfill (lib/plural-rules.ts) against Node's ICU, and i18next picking the
 * right `_few / _many / _two / _zero` strings when the runtime has no Intl.PluralRules (Hermes).
 */
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  GhostPluralRules,
  installPluralRules,
  nativePluralRulesWork,
} from '../src/lib/plural-rules';

const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const SAMPLES = [
  ...Array.from({ length: 251 }, (_, i) => i),
  1001,
  1011,
  1021,
  1_000_000,
  2_000_000,
  0.5,
  1.5,
  2.5,
  3.25,
  11.1,
];

describe('GhostPluralRules', () => {
  it.each(LOCALES)('%s: same category as ICU for 260 counts, same category list', (l) => {
    const icu = new Intl.PluralRules(l);
    const ours = new GhostPluralRules(l);
    for (const n of SAMPLES) expect(ours.select(n), `${l} ${n}`).toBe(icu.select(n));
    expect([...ours.resolvedOptions().pluralCategories].sort()).toEqual(
      [...icu.resolvedOptions().pluralCategories].sort(),
    );
  });

  it('reads region tags and falls back to English rules', () => {
    expect(new GhostPluralRules('ru-RU').select(22)).toBe('few');
    expect(new GhostPluralRules(['ar-EG']).select(11)).toBe('many');
    expect(new GhostPluralRules('xx').select(1)).toBe('one');
  });

  it('installs only when the runtime has none (Hermes) or a broken one', () => {
    expect(nativePluralRulesWork()).toBe(true); // Node
    const hermes: { Intl: Record<string, unknown> } = { Intl: {} };
    expect(installPluralRules(hermes)).toBe(true);
    expect(hermes.Intl.PluralRules).toBe(GhostPluralRules);
    const broken = {
      Intl: {
        PluralRules: class {
          select() {
            return 'other';
          }
        },
      },
    };
    expect(installPluralRules(broken as never)).toBe(true);
    expect(installPluralRules({ Intl: { PluralRules: Intl.PluralRules } } as never)).toBe(false);
  });
});

describe('i18next with the polyfill instead of Intl.PluralRules (as on Hermes)', () => {
  it('uses _few / _many in Russian and _two / _few / _many / _zero in Arabic', async () => {
    const real = Intl.PluralRules;
    try {
      (Intl as { PluralRules: unknown }).PluralRules = GhostPluralRules;
      const i = i18next.createInstance();
      await i.init({
        lng: 'ru',
        resources: {
          ru: {
            t: {
              d_one: '{{count}} день',
              d_few: '{{count}} дня',
              d_many: '{{count}} дней',
              d_other: '{{count}} дня',
            },
          },
          ar: {
            t: {
              d_zero: 'z',
              d_one: 'o',
              d_two: 't',
              d_few: 'f',
              d_many: 'm',
              d_other: 'x',
            },
          },
          bn: { t: { d_one: 'one', d_other: 'other' } },
          hi: { t: { d_one: 'one', d_other: 'other' } },
        },
        defaultNS: 't',
        ns: ['t'],
      });
      const ru = i.getFixedT('ru');
      expect([1, 2, 5, 11, 21, 22, 25].map((n) => ru('d', { count: n }))).toEqual([
        '1 день',
        '2 дня',
        '5 дней',
        '11 дней',
        '21 день',
        '22 дня',
        '25 дней',
      ]);
      const ar = i.getFixedT('ar');
      expect([0, 1, 2, 3, 11, 100].map((n) => ar('d', { count: n }))).toEqual([
        'z',
        'o',
        't',
        'f',
        'm',
        'x',
      ]);
      expect([0, 1, 2].map((n) => i.getFixedT('bn')('d', { count: n }))).toEqual([
        'one',
        'one',
        'other',
      ]);
      expect([0, 1, 2].map((n) => i.getFixedT('hi')('d', { count: n }))).toEqual([
        'one',
        'one',
        'other',
      ]);
    } finally {
      (Intl as { PluralRules: unknown }).PluralRules = real;
    }
  });
});
