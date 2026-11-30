/** Outside links (all open in the browser; the app itself only calls the API). */
import { GHOST_SITE, MAIN_SITE } from './config';
import { DEFAULT_APP_LOCALE, type GhostAppLocale } from './i18n-core';

/** ghostbee.io path in a locale: EN at `/`, the others at `/<code>/…` (apps/ghost i18n). */
export function ghostUrl(locale: GhostAppLocale, path: string): string {
  const p = path === '/' ? '' : path;
  return locale === DEFAULT_APP_LOCALE ? `${GHOST_SITE}${p || '/'}` : `${GHOST_SITE}/${locale}${p}`;
}

/** roambee.io legal pages (English is the binding text; the locale path explains that). */
export function legalUrl(locale: GhostAppLocale, doc: 'terms' | 'refund' | 'privacy'): string {
  const prefix = locale === DEFAULT_APP_LOCALE ? '' : `/${locale}`;
  return `${MAIN_SITE}${prefix}/legal/${doc}`;
}

export const esimGuideUrl = (l: GhostAppLocale) => ghostUrl(l, '/guide/esim');
export const privacyGuideUrl = (l: GhostAppLocale) => ghostUrl(l, '/guide/privacy');
/** The 100 still wallpapers (one page for every language). */
export const STATIC_WALLPAPERS_URL = `${GHOST_SITE}/wallpapers`;

/**
 * Settings screens for "Open eSIM settings", most specific first. Started with startActivity
 * (modules/ghost-secure), so a missing one falls through to the next.
 * - MANAGE_ALL_SIM_PROFILES_SETTINGS (API 31+): Network & internet › SIMs on Pixel / GrapheneOS.
 * - WIRELESS_SETTINGS: Network & internet (where the GrapheneOS "eSIM support" toggle is).
 */
export const SIM_SETTINGS_ACTIONS = [
  'android.settings.MANAGE_ALL_SIM_PROFILES_SETTINGS',
  'android.settings.WIRELESS_SETTINGS',
  'android.settings.SETTINGS',
];
export const NETWORK_SETTINGS_ACTIONS = [
  'android.settings.WIRELESS_SETTINGS',
  'android.settings.SETTINGS',
];
