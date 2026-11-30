/**
 * Country-name tables for runtimes without `Intl.DisplayNames` (React Native / Hermes, QA MOB-03).
 * The tables are generated from CLDR by `scripts/country-names-gen.mjs`, one lazy chunk per
 * locale, and give the same names the web gets from Intl. Browsers never need this module.
 *
 *   await loadCountryNames('de'); // countryName('de', 'de', 'Germany') → 'Deutschland'
 */
import { COUNTRY_NAME_LOADERS } from './generated/country-names';
import { isLocale, type Locale } from './locales';
import { type CountryNameTable, registerCountryNames } from './names';

const pending = new Map<Locale, Promise<boolean>>();

/**
 * Load and register the country-name table of `locale`. Resolves `false` for EN (catalog names)
 * and for locales without a table; never rejects (the English names stay as the fallback).
 */
export function loadCountryNames(locale: Locale | string): Promise<boolean> {
  if (!isLocale(locale)) return Promise.resolve(false);
  const loader = COUNTRY_NAME_LOADERS[locale];
  if (!loader) return Promise.resolve(false);
  let p = pending.get(locale);
  if (!p) {
    p = loader()
      .then((m) => {
        const mod = m as { default?: unknown };
        const table = (mod.default ?? m) as CountryNameTable;
        registerCountryNames(locale, table);
        return true;
      })
      .catch(() => {
        pending.delete(locale);
        return false;
      });
    pending.set(locale, p);
  }
  return p;
}
