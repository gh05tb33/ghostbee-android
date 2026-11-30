import { DEFAULT_LOCALE, isLocale, LOCALES, type Locale } from './locales';

/**
 * Per-country, per-locale names that override `Intl.DisplayNames` (`'*'` = every non-EN locale).
 * Add an entry when CLDR's name is unsuitable for a travel product (too formal, politically
 * qualified, or missing). Keys are lowercase ISO codes.
 */
export const COUNTRY_NAME_OVERRIDES: Readonly<
  Record<string, Partial<Record<Locale | '*', string>>>
> = {};

/** Codes whose CLDR "long" name carries a qualifier ("Hong Kong SAR China", "Myanmar (Burma)"). */
const SHORT_STYLE = new Set(['hk', 'mo', 'ps', 'mm']);
/**
 * Many locales have no short form for these either and still say "Myanmar (Burma)" / "Мʼянма
 * (Бірма)"; for SHORT_STYLE codes a trailing parenthetical is dropped. Other qualifiers stay:
 * "Конго (Киншаса)" is how bg tells the two Congos apart.
 */
const TRAILING_QUALIFIER = /\s*[(（][^()（）]+[)）]\s*$/;

/** Country code → name in one locale (generated from CLDR, `packages/i18n/country-names/`). */
export type CountryNameTable = Readonly<Record<string, string>>;

const tables = new Map<Locale, CountryNameTable>();
let tablesVersion = 0;
const tableListeners = new Set<() => void>();

/**
 * Use `table` for `locale` (React Native, where `Intl.DisplayNames` is missing). Subscribers
 * (`useDestinationName`) re-render so lists switch from the English fallback to the table.
 */
export function registerCountryNames(locale: Locale, table: CountryNameTable): void {
  if (tables.get(locale) === table) return;
  tables.set(locale, table);
  tablesVersion++;
  for (const l of tableListeners) l();
}

/** Bumped by every `registerCountryNames` (for `useSyncExternalStore`). */
export const countryNamesVersion = (): number => tablesVersion;

export function subscribeCountryNames(listener: () => void): () => void {
  tableListeners.add(listener);
  return () => {
    tableListeners.delete(listener);
  };
}

type Namer = { long?: Intl.DisplayNames; short?: Intl.DisplayNames };
const displayNames = new Map<Locale, Namer>();

function namer(locale: Locale): Namer {
  let n = displayNames.get(locale);
  if (n) return n;
  n = {};
  const DN = (Intl as { DisplayNames?: typeof Intl.DisplayNames }).DisplayNames;
  if (typeof DN === 'function') {
    try {
      const intl = LOCALES[locale].intl;
      // A language Intl has no data for (ht in ICU 2026; thin browser ICU builds) would get the
      // runtime's default language (German names on a Haitian page): keep the English names then.
      if (DN.supportedLocalesOf([intl]).length) {
        n.long = new DN([intl], { type: 'region', fallback: 'none' });
        n.short = new DN([intl], { type: 'region', style: 'short', fallback: 'none' });
      }
    } catch {
      /* unsupported locale data */
    }
  }
  displayNames.set(locale, n);
  return n;
}

/** Country name in `locale`; `english` (catalog name) for EN and whenever Intl has no name. */
export function countryName(code: string, locale: Locale | string, english: string): string {
  const l: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  if (l === DEFAULT_LOCALE) return english;
  const o = COUNTRY_NAME_OVERRIDES[code];
  const override = o?.[l] ?? o?.['*'];
  if (override) return override;
  const table = tables.get(l);
  if (table) return table[code] ?? english;
  const n = namer(l);
  const dn = SHORT_STYLE.has(code) ? (n.short ?? n.long) : n.long;
  try {
    const raw = dn?.of(code.toUpperCase());
    const name = raw && SHORT_STYLE.has(code) ? raw.replace(TRAILING_QUALIFIER, '') : raw;
    return name && name.toUpperCase() !== code.toUpperCase() ? name : english;
  } catch {
    return english;
  }
}

export type RegionNames = Readonly<Partial<Record<string, string>>>;

/** Region name from the locale's `common:region.names` map, else `english` (the catalog name). */
export function regionName(
  code: string,
  locale: Locale | string,
  english: string,
  names?: RegionNames | null,
): string {
  if (!isLocale(locale) || locale === DEFAULT_LOCALE) return english;
  const v = code && names && typeof names === 'object' ? names[code] : undefined;
  return typeof v === 'string' && v ? v : english;
}
