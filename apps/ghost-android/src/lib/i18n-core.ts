/**
 * The app's i18n: the `ghostApp` namespace of @ghostbee/i18n, bundled statically for its 10 locales
 * (NAMESPACE_LOCALES.ghostApp, same as ghostbee.io). EN is the source and the fallback.
 * Direction comes from the locale registry (`dir`), never a hard-coded list.
 */
import {
  LOCALES,
  type Locale,
  type LocaleMeta,
  localeDir,
  NAMESPACE_LOCALES,
} from '@ghostbee/i18n/registry';
import { ghostApp } from '@ghostbee/i18n/static/ghostApp';
import i18next, { type i18n as I18n, type Resource } from 'i18next';
import { installPluralRules } from './plural-rules';

// Before any i18next instance: Hermes has no Intl.PluralRules (ru / ar plurals).
installPluralRules();

export type GhostAppLocale = (typeof NAMESPACE_LOCALES.ghostApp)[number];
export const APP_LOCALES: readonly GhostAppLocale[] = NAMESPACE_LOCALES.ghostApp;
export const DEFAULT_APP_LOCALE: GhostAppLocale = 'en';
export const NS = 'ghostApp';

export const isAppLocale = (v: unknown): v is GhostAppLocale =>
  typeof v === 'string' && (APP_LOCALES as readonly string[]).includes(v);

/** Device tag (`pt-BR`, `zh-Hans-CN`, `ar_EG`) → one of the app locales, else EN. */
export function pickLocale(tags: readonly (string | null | undefined)[]): GhostAppLocale {
  for (const tag of tags) {
    const lang = tag?.toLowerCase().split(/[-_]/)[0];
    if (isAppLocale(lang)) return lang;
  }
  return DEFAULT_APP_LOCALE;
}

/**
 * Intl tag for formatters: the same as @ghostbee/i18n `intlLocale()` (registry `intl` plus the
 * forced numbering system, e.g. `bn-BD-u-nu-latn`: Latin digits for prices like every surface).
 */
export const intlOf = (l: GhostAppLocale): string => {
  const m: LocaleMeta = LOCALES[l as Locale];
  return m.numbering ? `${m.intl}-u-nu-${m.numbering}` : m.intl;
};
/**
 * The registry's forced numbering system as an Intl option too: Hermes ignores the `-u-nu-latn`
 * extension of the tag (Bengali prices came out in Bengali digits), the option it honours.
 */
export const numberingOf = (l: GhostAppLocale): { numberingSystem?: string } => {
  const m: LocaleMeta = LOCALES[l as Locale];
  return m.numbering ? { numberingSystem: m.numbering } : {};
};

const countFormats = new Map<GhostAppLocale, Intl.NumberFormat>();
/** A count / small number in a label, with the same digits as the amounts next to it. */
export function formatCount(n: number, l: GhostAppLocale): string {
  let f = countFormats.get(l);
  if (!f) {
    f = new Intl.NumberFormat(intlOf(l), { useGrouping: false, ...numberingOf(l) });
    countFormats.set(l, f);
  }
  return f.format(n);
}

export const dirOf = (l: GhostAppLocale): 'ltr' | 'rtl' => localeDir(l);
export const nativeNameOf = (l: GhostAppLocale): string => LOCALES[l as Locale].nativeName;

/** Scripts the bundled Latin / Cyrillic fonts don't cover: use the system font for body text. */
export const SYSTEM_FONT_LOCALES: ReadonlySet<GhostAppLocale> = new Set(['zh', 'hi', 'bn', 'ar']);

const LRI = '⁦';
const PDI = '⁩';
/** Keeps a Latin value (handle, address, amount, order number) in one piece inside RTL text. */
export const ltr = (v: string | number) => `${LRI}${v}${PDI}`;

export function createAppI18n(locale: GhostAppLocale): I18n {
  const resources: Resource = {};
  for (const l of APP_LOCALES) {
    const r = ghostApp[l as Locale];
    if (r) resources[l] = { [NS]: r as Resource[string][string] };
  }
  const instance = i18next.createInstance();
  void instance.init({
    resources,
    lng: locale,
    fallbackLng: DEFAULT_APP_LOCALE,
    ns: [NS],
    defaultNS: NS,
    // Every interpolated number (counts included) goes through the locale's formatter, so a
    // label never mixes Latin counts with Arabic-Indic amounts (Android ICU formats `ar` with
    // Arabic-Indic digits). Plural selection still uses the raw `count`.
    interpolation: { escapeValue: false, alwaysFormat: true },
    returnNull: false,
    initAsync: false,
  });
  const ip = instance.services.interpolator as unknown as {
    format: (v: unknown, f: string | undefined, lng: string, o: unknown) => unknown;
  };
  const builtIn = ip.format.bind(ip);
  ip.format = (v, f, lng, o) =>
    typeof v === 'number' && !f && Number.isFinite(v)
      ? formatCount(v, isAppLocale(lng) ? lng : locale)
      : builtIn(v, f, lng, o);
  return instance;
}
