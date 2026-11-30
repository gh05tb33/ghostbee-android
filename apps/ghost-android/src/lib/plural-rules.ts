/**
 * Intl.PluralRules for the app's 10 locales (CLDR cardinal rules), installed when the runtime has
 * none or a broken one: Hermes ships no Intl.PluralRules, so i18next fell back to one / other
 * and Russian / Arabic never got their `_few`, `_many`, `_two`, `_zero` strings.
 * Tested against Node's ICU in test/plural-rules.test.ts. Ordinals are not used (always `other`).
 */
type Cat = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

interface Ops {
  /** Absolute value. */
  n: number;
  /** Integer digits. */
  i: number;
  /** Number of visible fraction digits. */
  v: number;
}

function ops(x: number): Ops {
  const n = Math.abs(x);
  const s = String(n);
  const dot = s.indexOf('.');
  return { n, i: Math.floor(n), v: dot < 0 || s.includes('e') ? 0 : s.length - dot - 1 };
}

const millions = ({ i, v }: Ops) => v === 0 && i !== 0 && i % 1_000_000 === 0;

const RULES: Record<string, { cats: Cat[]; select: (o: Ops) => Cat }> = {
  en: { cats: ['one', 'other'], select: ({ i, v }) => (i === 1 && v === 0 ? 'one' : 'other') },
  de: { cats: ['one', 'other'], select: ({ i, v }) => (i === 1 && v === 0 ? 'one' : 'other') },
  es: {
    cats: ['one', 'many', 'other'],
    select: (o) => (o.n === 1 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  fr: {
    cats: ['one', 'many', 'other'],
    select: (o) => (o.i === 0 || o.i === 1 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  pt: {
    cats: ['one', 'many', 'other'],
    select: (o) => (o.i === 0 || o.i === 1 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  hi: { cats: ['one', 'other'], select: ({ i, n }) => (i === 0 || n === 1 ? 'one' : 'other') },
  bn: { cats: ['one', 'other'], select: ({ i, n }) => (i === 0 || n === 1 ? 'one' : 'other') },
  zh: { cats: ['other'], select: () => 'other' },
  ru: {
    cats: ['one', 'few', 'many', 'other'],
    select: ({ i, v }) => {
      if (v !== 0) return 'other';
      const m10 = i % 10;
      const m100 = i % 100;
      if (m10 === 1 && m100 !== 11) return 'one';
      if (m10 >= 2 && m10 <= 4 && !(m100 >= 12 && m100 <= 14)) return 'few';
      return 'many';
    },
  },
  ar: {
    cats: ['zero', 'one', 'two', 'few', 'many', 'other'],
    select: ({ n }) => {
      if (n === 0) return 'zero';
      if (n === 1) return 'one';
      if (n === 2) return 'two';
      if (!Number.isInteger(n)) return 'other';
      const m100 = n % 100;
      if (m100 >= 3 && m100 <= 10) return 'few';
      if (m100 >= 11 && m100 <= 99) return 'many';
      return 'other';
    },
  },
};

const langOf = (locales?: string | readonly string[]) => {
  const tag = (Array.isArray(locales) ? locales[0] : locales) ?? 'en';
  const l = String(tag).toLowerCase().split(/[-_]/)[0]!;
  return RULES[l] ? l : 'en';
};

export class GhostPluralRules {
  private readonly lang: string;
  private readonly type: 'cardinal' | 'ordinal';
  constructor(locales?: string | readonly string[], options?: { type?: 'cardinal' | 'ordinal' }) {
    this.lang = langOf(locales);
    this.type = options?.type === 'ordinal' ? 'ordinal' : 'cardinal';
  }
  select(x: number): Cat {
    if (this.type === 'ordinal' || !Number.isFinite(Number(x))) return 'other';
    return RULES[this.lang]!.select(ops(Number(x)));
  }
  resolvedOptions() {
    return {
      locale: this.lang,
      type: this.type,
      pluralCategories: this.type === 'ordinal' ? ['other'] : [...RULES[this.lang]!.cats],
      minimumIntegerDigits: 1,
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    };
  }
  static supportedLocalesOf(locales: string | readonly string[]): string[] {
    return (Array.isArray(locales) ? locales : [locales]).filter((l) => RULES[langOf(l)]);
  }
}

/** True when the runtime's PluralRules knows Russian `few` and Arabic `two` (Hermes: none). */
export function nativePluralRulesWork(I: { PluralRules?: unknown } = Intl): boolean {
  try {
    const P = I.PluralRules as typeof Intl.PluralRules | undefined;
    return Boolean(P) && new P!('ru').select(3) === 'few' && new P!('ar').select(2) === 'two';
  } catch {
    return false;
  }
}

/** Installs GhostPluralRules as Intl.PluralRules when the runtime's is missing or broken. */
export function installPluralRules(g: { Intl?: Record<string, unknown> } = globalThis as never) {
  const I = (g.Intl ?? {}) as Record<string, unknown>;
  if (nativePluralRulesWork(I as { PluralRules?: unknown })) return false;
  I.PluralRules = GhostPluralRules;
  if (!g.Intl) g.Intl = I;
  return true;
}
