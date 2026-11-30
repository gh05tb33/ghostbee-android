/** Number, money, data and time formatting with Intl (tabular digits are set in the UI). */
import type { TFunction } from 'i18next';
import { dirOf, type GhostAppLocale, intlOf, numberingOf } from './i18n-core';

const cache = new Map<string, Intl.NumberFormat>();
function nf(intl: string, o: Intl.NumberFormatOptions) {
  const k = `${intl}|${JSON.stringify(o)}`;
  let f = cache.get(k);
  if (!f) {
    // `intl` carries -u-nu-<x> for the registry's numbering; Hermes reads only the option.
    const nu = /-u-nu-([a-z]+)/.exec(intl)?.[1];
    f = new Intl.NumberFormat(intl, nu ? { numberingSystem: nu, ...o } : o);
    cache.set(k, f);
  }
  return f;
}

const FSI = '\u2068';
const PDI = '\u2069';
/**
 * RTL locales: an amount ("‏١٠٫٩٠ US$") or a data size ("١ GB") as one bidi island (first-strong
 * isolate), so neighbouring numbers and Latin units in the sentence can't reorder it.
 */
export const isolate = (s: string, locale: GhostAppLocale) =>
  dirOf(locale) === 'rtl' ? `${FSI}${s}${PDI}` : s;

/** Minor units → "€4.90" in the locale. */
export function money(cents: number, currency: 'EUR' | 'USD', locale: GhostAppLocale): string {
  return isolate(
    nf(intlOf(locale), { style: 'currency', currency, minimumFractionDigits: 2 }).format(
      cents / 100,
    ),
    locale,
  );
}

/** Whole-euro amounts without cents ("€2,000"), others like money(). */
export function moneyShort(cents: number, currency: 'EUR' | 'USD', locale: GhostAppLocale): string {
  if (cents % 100 !== 0) return money(cents, currency, locale);
  return isolate(
    nf(intlOf(locale), { style: 'currency', currency, maximumFractionDigits: 0 }).format(
      cents / 100,
    ),
    locale,
  );
}

/** MB → "5 GB" / "500 MB" (1 GB = 1024 MB, like the catalog). */
export function dataAmount(mb: number, locale: GhostAppLocale, t: TFunction): string {
  if (mb >= 1024) {
    const gb = mb / 1024;
    const v = nf(intlOf(locale), { maximumFractionDigits: gb < 10 ? 1 : 0 }).format(gb);
    return isolate(t('units.gb', { value: v }), locale);
  }
  return isolate(
    t('units.mb', { value: nf(intlOf(locale), { maximumFractionDigits: 0 }).format(mb) }),
    locale,
  );
}

/** A file size in decimal MB with one digit ("25.8 MB"), e.g. the update APK. */
export function fileSize(bytes: number, locale: GhostAppLocale, t: TFunction): string {
  const v = nf(intlOf(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    bytes / 1_000_000,
  );
  return isolate(t('units.mb', { value: v }), locale);
}

export const days = (n: number, t: TFunction) => t('units.days', { count: n });

export function dateOnly(iso: string, locale: GhostAppLocale): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat(intlOf(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
    ...numberingOf(locale),
  }).format(d);
}

export function dateTime(iso: string, locale: GhostAppLocale): string {
  return new Intl.DateTimeFormat(intlOf(locale), {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...numberingOf(locale),
  }).format(new Date(iso));
}

export function timeOfDay(ms: number, locale: GhostAppLocale): string {
  return new Intl.DateTimeFormat(intlOf(locale), {
    timeStyle: 'short',
    ...numberingOf(locale),
  }).format(new Date(ms));
}

/** "12:05" / "1:02:05" countdown (digits are locale-neutral on purpose: it ticks). */
export function countdown(msLeft: number): string {
  const s = Math.max(0, Math.floor(msLeft / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  const ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Keeps a number and its unit on one line: the catalogs write "5 %" / "30 GB" with a normal
 * space, which Android may break between the two. Swaps that space for a no-break space.
 */
export const keepUnits = (s: string) => s.replace(/(\d) (%|GB|MB)/g, '$1\u00a0$2');
