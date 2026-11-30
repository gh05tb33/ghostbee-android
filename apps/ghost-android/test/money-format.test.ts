/**
 * Money and credit logic of the app: top-up validation against the shared rule, the "Top up €z"
 * suggestion over many shortfalls, price formatting in the 10 app locales (digits, the .90 ending,
 * whole euros), data amounts, and the crypto amount strings per asset (the app shows
 * `invoice.amount` as is, so the API / demo precision is what the customer sees).
 */

import { LOCALES, type Locale } from '@ghostbee/i18n/registry';
import {
  GHOST_CREDIT_MAX_BALANCE_CENTS,
  GHOST_CREDIT_MAX_TOPUP_CENTS,
  GHOST_CREDIT_MIN_TOPUP_CENTS,
  GHOST_CREDIT_TOPUP_PRESETS,
  ghostTopupAmountOk,
} from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import {
  DEMO_ASSETS,
  DEMO_DESTINATIONS,
  DEMO_MARKUP_PCT,
  DEMO_PLANS,
  DEMO_RATES,
} from '../src/demo/catalog';
import { demoAmount } from '../src/demo/fake-api';
import {
  creditLimits,
  DEFAULT_CREDIT_LIMITS,
  headroom,
  parseEuros,
  shortBy,
  suggestTopup,
  topupLimitReached,
  topupProblem,
} from '../src/lib/credit';
import { countdown, dataAmount, dateOnly, keepUnits, money, moneyShort } from '../src/lib/format';
import { APP_LOCALES, createAppI18n, intlOf } from '../src/lib/i18n-core';

const L = DEFAULT_CREDIT_LIMITS;

/** Maps Arabic-Indic, Persian and Bengali digits to ASCII (to read a formatted number). */
const latin = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x9e6));
const NON_ASCII_DIGIT = /[٠-٩۰-۹০-৯०-९]/;

describe('top-up validation', () => {
  it('matches the shared ghostTopupAmountOk rule for every amount around the limits', () => {
    const amounts = [
      0,
      1,
      99,
      100,
      2399,
      2400,
      2499,
      2500,
      2501,
      2550,
      2600,
      9999,
      10_000,
      199_900,
      199_999,
      200_000,
      200_001,
      200_100,
      250_000,
      -2500,
      2500.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (let c = 0; c <= 210_000; c += 37) amounts.push(c);
    for (const a of amounts) {
      const p = topupProblem(a, L, 0, 0);
      expect(p === null, String(a)).toBe(ghostTopupAmountOk(a));
    }
  });

  it('uses the defaults of the shared constants (€25 to €2,000, balance €2,500)', () => {
    expect(L).toEqual({
      minTopupCents: GHOST_CREDIT_MIN_TOPUP_CENTS,
      maxTopupCents: GHOST_CREDIT_MAX_TOPUP_CENTS,
      presetsCents: [...GHOST_CREDIT_TOPUP_PRESETS],
      maxBalanceCents: GHOST_CREDIT_MAX_BALANCE_CENTS,
    });
    expect(creditLimits(DEMO_PLANS.credit)).toEqual(L);
  });

  it('reports the first problem in a fixed order: whole → min → max → headroom', () => {
    expect(topupProblem(2450, L, 0, 0)).toBe('whole');
    expect(topupProblem(2400, L, 0, 0)).toBe('min');
    expect(topupProblem(250_000, L, 0, 0)).toBe('max');
    expect(topupProblem(250_000, L, 249_000, 0)).toBe('max');
    expect(topupProblem(2500, L, 249_000, 0)).toBe('headroom');
    expect(topupProblem(2500, L, 0, 248_000)).toBe('headroom');
    expect(topupProblem(2500, L, 0, 247_500)).toBeNull();
  });

  it('headroom never goes below 0 and counts unpaid top-ups like the balance', () => {
    for (let b = 0; b <= 300_000; b += 12_345)
      for (let p = 0; p <= 300_000; p += 23_456) {
        const h = headroom(L, b, p);
        expect(h).toBeGreaterThanOrEqual(0);
        expect(h).toBe(Math.max(0, L.maxBalanceCents - b - p));
        expect(headroom(L, b + p, 0)).toBe(h);
      }
  });

  it('reads the "other amount" field as whole euros only', () => {
    expect(parseEuros('25')).toBe(2500);
    expect(parseEuros('0025')).toBe(2500);
    expect(parseEuros(' 2000 ')).toBe(200_000);
    expect(parseEuros('9999999')).toBe(999_999_900);
    expect(parseEuros('')).toBeNull();
    expect(parseEuros('   ')).toBeNull();
    for (const bad of [
      '12.5',
      '12,5',
      '-25',
      '+25',
      '1e3',
      '25€',
      '€25',
      '10000000',
      '2 000',
      '0x19',
    ])
      expect(parseEuros(bad), bad).toBeNaN();
    // A zero is a number (then "min"), not empty.
    expect(parseEuros('0')).toBe(0);
    expect(topupProblem(parseEuros('0')!, L, 0, 0)).toBe('min');
    // NaN is refused as "whole", never accepted.
    expect(topupProblem(parseEuros('abc')!, L, 0, 0)).toBe('whole');
  });

  it('reads digits typed on an Arabic, Persian, Hindi, Bengali or full-width keyboard', () => {
    expect(parseEuros('٢٥')).toBe(2500);
    expect(parseEuros('۲۵۰')).toBe(25_000);
    expect(parseEuros('२५')).toBe(2500);
    expect(parseEuros('২৫')).toBe(2500);
    expect(parseEuros('２５')).toBe(2500);
  });

  it('refuses decimals and separators instead of stripping them into another amount', () => {
    for (const s of ['12.5', '25.00', '25,00', '2 500', '٢٫٥', '€25', '25€', '-25'])
      expect(parseEuros(s), s).toBeNaN();
  });
});

describe('"Top up €z" suggestion', () => {
  const shortfalls: number[] = [];
  for (let s = 1; s <= 260_000; s += 97) shortfalls.push(s);
  shortfalls.push(
    1,
    99,
    100,
    101,
    2499,
    2500,
    2501,
    5000,
    5001,
    199_999,
    200_000,
    200_001,
    999_999,
  );

  it('is a whole-euro amount within the limits for every shortfall (never a combined payment)', () => {
    for (const s of shortfalls) {
      const z = suggestTopup(s, L)!;
      expect(z, String(s)).not.toBeNull();
      expect(ghostTopupAmountOk(z), String(s)).toBe(true);
    }
  });

  it('covers the shortfall when one top-up can, and is the smallest preset that does', () => {
    for (const s of shortfalls) {
      const z = suggestTopup(s, L)!;
      if (s <= L.maxTopupCents) expect(z, String(s)).toBeGreaterThanOrEqual(s);
      else expect(z).toBe(L.maxTopupCents);
      const smaller = L.presetsCents.filter((p) => p < z && p >= s);
      expect(smaller, String(s)).toEqual([]);
      if (s <= L.presetsCents.at(-1)!) expect(L.presetsCents).toContain(z);
    }
  });

  it('rounds up to whole euros between sparse presets', () => {
    const sparse = creditLimits({
      minTopupCents: 2500,
      maxTopupCents: 200_000,
      presetsCents: [2500],
    });
    for (const s of shortfalls.filter((x) => x > 2500 && x <= 200_000)) {
      const z = suggestTopup(s, sparse)!;
      expect(z).toBe(Math.ceil(s / 100) * 100);
    }
  });

  it('nothing to suggest when nothing is short', () => {
    for (const s of [0, -1, -2500]) expect(suggestTopup(s, L)).toBeNull();
    expect(shortBy(1290, 1290)).toBe(0);
    expect(shortBy(1290, 1289)).toBe(1);
  });

  it('a suggested top-up for a short plan always makes the plan payable', () => {
    for (const d of DEMO_DESTINATIONS)
      for (const p of [...d.plans, ...(d.nonstop?.plans ?? [])])
        for (const balance of [0, 100, 990, 1290, 4990]) {
          const short = shortBy(p.prices.EUR, balance);
          if (!short) continue;
          const z = suggestTopup(short, L)!;
          expect(balance + z).toBeGreaterThanOrEqual(p.prices.EUR);
        }
  });

  // With the balance and unpaid top-ups the suggestion stays within the balance limit: with
  // €2,490 pending nothing fits ("Balance limit reached"), never a "Top up €25" the API refuses.
  it('never suggests a top-up the balance limit would refuse (headroom)', () => {
    const r = (pendingCents: number, balanceCents = 0) => ({ balanceCents, pendingCents });
    expect(suggestTopup(1290, L, r(249_000))).toBeNull();
    expect(topupLimitReached(1290, L, r(249_000))).toBe(true);
    expect(topupLimitReached(0, L, r(249_000))).toBe(false);
    // Room for a preset: the smallest preset that covers the shortfall.
    expect(suggestTopup(1290, L, r(240_000))).toBe(2500);
    // Room of €30: the €50 preset would be refused, the shortfall rounded up still fits.
    expect(suggestTopup(2601, L, r(247_000))).toBe(2700);
    for (const pending of [0, 50_000, 200_000, 240_000, 247_500, 249_000, 250_000])
      for (const balance of [0, 990, 10_000])
        for (const short of [1, 990, 2500, 2501, 12_000, 199_999]) {
          const z = suggestTopup(short, L, r(pending, balance));
          if (z === null) continue;
          expect(topupProblem(z, L, balance, pending), `${short}/${pending}/${balance}`).toBeNull();
          expect(z).toBeGreaterThanOrEqual(short);
        }
  });
});

/* ------------------------------------------------------------------ formatting */

const decimalSep = (l: (typeof APP_LOCALES)[number]) =>
  new Intl.NumberFormat(intlOf(l)).formatToParts(1.5).find((p) => p.type === 'decimal')!.value;

const ALL_PRICES = DEMO_DESTINATIONS.flatMap((d) => [
  ...d.plans.map((p) => p.prices),
  ...(d.nonstop?.plans.map((p) => p.prices) ?? []),
]);

describe('price formatting in the 10 app locales', () => {
  it('every demo plan price (EUR and USD) ends in .90', () => {
    expect(ALL_PRICES.length).toBeGreaterThan(60);
    for (const p of ALL_PRICES) {
      expect(p.EUR % 100).toBe(90);
      expect(p.USD % 100).toBe(90);
    }
  });

  it.each(APP_LOCALES)(
    '%s: prices keep two decimals with the locale separator and the .90',
    (l) => {
      const sep = decimalSep(l);
      for (const p of ALL_PRICES.slice(0, 40)) {
        const s = latin(money(p.EUR, 'EUR', l));
        const euros = Math.floor(p.EUR / 100);
        expect(s, s).toContain(`${sep}90`);
        expect(s.replace(/[^\d]/g, '')).toBe(`${euros}90`);
        expect(s).toMatch(/€/);
        expect(latin(money(p.USD, 'USD', l))).toMatch(/\$/);
      }
    },
  );

  it.each(APP_LOCALES)('%s: whole euros drop the cents, others keep them', (l) => {
    const sep = decimalSep(l);
    for (const c of [2500, 5000, 200_000]) {
      const s = latin(moneyShort(c, 'EUR', l));
      expect(s).not.toContain(`${sep}00`);
      expect(s.replace(/[^\d]/g, '')).toBe(String(c / 100));
    }
    expect(moneyShort(1290, 'EUR', l)).toBe(money(1290, 'EUR', l));
    expect(latin(money(0, 'EUR', l)).replace(/[^\d]/g, '')).toBe('000');
  });

  it('formats a few amounts exactly in EN and DE', () => {
    expect(money(1290, 'EUR', 'en')).toBe('€12.90');
    expect(money(200_000, 'EUR', 'en')).toBe('€2,000.00');
    expect(moneyShort(200_000, 'EUR', 'en')).toBe('€2,000');
    expect(money(1290, 'EUR', 'de')).toBe('12,90 €');
    expect(moneyShort(250_000, 'EUR', 'de')).toBe('2.500 €');
  });

  it('uses Latin digits in the 9 locales other than Bengali', () => {
    for (const l of APP_LOCALES.filter((x) => x !== 'bn')) {
      expect(money(123_490, 'EUR', l), l).not.toMatch(NON_ASCII_DIGIT);
      expect(dataAmount(5120, l, createAppI18n(l).t), l).not.toMatch(NON_ASCII_DIGIT);
    }
  });

  // lib/i18n-core `intlOf` appends the registry's `numbering` like @ghostbee/i18n `intlLocale`
  // (`bn-BD-u-nu-latn`: Latin digits like prices, cards and receipts, owner 2026-11-22).
  it('formats with the same Intl tag as @ghostbee/i18n intlLocale (registry numbering)', () => {
    for (const l of APP_LOCALES) {
      const m = LOCALES[l as Locale] as { intl: string; numbering?: string };
      expect(intlOf(l), l).toBe(m.numbering ? `${m.intl}-u-nu-${m.numbering}` : m.intl);
    }
  });

  it('shows Bengali prices with Latin digits (owner rule, registry numbering latn)', () => {
    expect(money(1290, 'EUR', 'bn')).not.toMatch(NON_ASCII_DIGIT);
  });

  it('keeps a number and its unit together', () => {
    expect(keepUnits('5 GB · 30 %')).toBe('5 GB · 30 %');
    expect(keepUnits('500 MB')).toBe('500 MB');
    expect(keepUnits('GB 5')).toBe('GB 5');
  });

  it('countdown digits are locale-neutral and never negative', () => {
    expect(countdown(-5000)).toBe('0:00');
    expect(countdown(59_999)).toBe('0:59');
    expect(countdown(30 * 60_000)).toBe('30:00');
    expect(countdown(3_600_000)).toBe('1:00:00');
    expect(countdown(3_725_000)).toBe('1:02:05');
  });

  it('dates of a day-only value never shift by the time zone', () => {
    for (const l of APP_LOCALES) expect(latin(dateOnly('2026-12-01', l)), l).toMatch(/1|01/);
    expect(dateOnly('2026-12-01', 'en')).toBe('1 Dec 2026');
  });
});

describe('data amounts', () => {
  const t = createAppI18n('en').t;

  it('switches to GB at 1024 MB and keeps one decimal below 10 GB', () => {
    expect(dataAmount(0, 'en', t)).toBe('0 MB');
    expect(dataAmount(1023, 'en', t)).toBe('1,023 MB');
    expect(dataAmount(1024, 'en', t)).toBe('1 GB');
    expect(dataAmount(1536, 'en', t)).toBe('1.5 GB');
    expect(dataAmount(5120, 'en', t)).toBe('5 GB');
    expect(dataAmount(10 * 1024, 'en', t)).toBe('10 GB');
    expect(dataAmount(20 * 1024, 'en', t)).toBe('20 GB');
  });

  // Data LEFT is rounded half up: 9.96 GB shows "10 GB", 10.5 GB shows "11 GB". Never shows more
  // than one plan's total for the catalog shapes, but a customer can read "1 GB left" at 0.95 GB.
  it('rounds to the nearest shown unit (documented: can round data left up)', () => {
    expect(dataAmount(Math.round(9.96 * 1024), 'en', t)).toBe('10 GB');
    expect(dataAmount(Math.round(10.5 * 1024), 'en', t)).toBe('11 GB');
    expect(dataAmount(Math.round(0.97 * 1024), 'en', t)).toBe('993 MB');
  });

  it.each(APP_LOCALES)('%s: every catalog plan size formats with a unit', (l) => {
    const tl = createAppI18n(l).t;
    for (const gb of [1, 3, 5, 10, 20]) {
      const s = latin(dataAmount(gb * 1024, l, tl));
      expect(s).toContain(String(gb));
      expect(s).not.toMatch(/\{\{|\}\}/);
    }
  });
});

/* ------------------------------------------------------------------ crypto amounts */

/** API precision per asset (apps/api/src/services/crypto/amount.ts + migrations amount_precision). */
const API_PRECISION: Record<string, number> = {
  'btc-bitcoin': 8,
  'usdt-tron': 2,
  'trx-tron': 2,
  'ton-ton': 3,
  'usdt-ton': 2,
  'usdc-ethereum': 2,
};

describe('crypto amount strings (shown verbatim from invoice.amount)', () => {
  it('the demo quotes each asset with the API precision, never more than its decimals', () => {
    for (const a of DEMO_ASSETS) {
      const r = DEMO_RATES[a.id]!;
      expect(r, a.id).toBeDefined();
      expect(r.precision, a.id).toBe(API_PRECISION[a.id]);
      expect(r.precision).toBeLessThanOrEqual(a.decimals);
    }
  });

  it('has exactly `precision` decimals and never asks for less than the quote (rounded up)', () => {
    for (const a of DEMO_ASSETS) {
      const { precision, eur } = DEMO_RATES[a.id]!;
      for (const p of ALL_PRICES.slice(0, 30)) {
        const { amount } = demoAmount(p.EUR, a.id);
        expect(amount, `${a.id} ${amount}`).toMatch(new RegExp(`^\\d+\\.\\d{${precision}}$`));
        const owed = ((p.EUR / 100) * (1 + DEMO_MARKUP_PCT / 100)) / eur;
        expect(Number(amount) + 1e-12).toBeGreaterThanOrEqual(owed);
        expect(Number(amount) - owed).toBeLessThan(10 ** -precision + 1e-9);
      }
    }
  });
});
