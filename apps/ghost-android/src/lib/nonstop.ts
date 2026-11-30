/** Nonstop (daily data at full speed, then a slower speed for the rest of the day): view helpers. */
import type { GhostNonstop, GhostNonstopPlan } from '@ghostbee/shared/ghost';
import type { TFunction } from 'i18next';
import { dataAmount } from './format';
import { type GhostAppLocale, intlOf } from './i18n-core';

/** The lengths on offer, shortest first (the only values the days picker shows). */
export const nonstopDays = (n: Pick<GhostNonstop, 'plans'>): number[] =>
  [...new Set(n.plans.map((p) => p.days))].sort((a, b) => a - b);

/** The plan for `days`, or null when that length is not offered (422 `not_offered`). */
export const nonstopPlanFor = (
  n: Pick<GhostNonstop, 'plans'>,
  days: number,
): GhostNonstopPlan | null => n.plans.find((p) => p.days === days) ?? null;

/** Lowest price per day (EUR cents) across the lengths, for "from €x a day". */
export const nonstopFromPerDay = (n: Pick<GhostNonstop, 'plans'>) =>
  Math.min(...n.plans.map((p) => p.perDayPrices.EUR));

/** A sensible first choice: 7 days when offered, else the shortest. */
export function defaultNonstopDays(n: Pick<GhostNonstop, 'plans'>): number {
  const d = nonstopDays(n);
  return d.includes(7) ? 7 : d[0]!;
}

/**
 * `allowedDays` of a `422 validation_failed` with `details: { 'body.days': ['not_offered'],
 * allowedDays }` (services/ghost/orders.ts), else null.
 */
export function notOfferedDays(e: unknown): number[] | null {
  const x = e as { code?: string; details?: Record<string, unknown> } | null;
  if (x?.code !== 'validation_failed') return null;
  const flagged = x.details?.['body.days'];
  if (!Array.isArray(flagged) || !flagged.includes('not_offered')) return null;
  const allowed = x.details?.allowedDays;
  return Array.isArray(allowed) ? allowed.map(Number).filter(Number.isFinite) : [];
}

/** "1 Mbps" / "512 kbps" in the locale's digits. */
export function speedText(kbps: number, locale: GhostAppLocale, t: TFunction): string {
  const nf = new Intl.NumberFormat(intlOf(locale), { maximumFractionDigits: 1 });
  return kbps >= 1000
    ? t('units.mbps', { value: nf.format(kbps / 1000) })
    : t('units.kbps', { value: nf.format(kbps) });
}

/**
 * The fair-use line from the API's numbers (dailyMb, throttleKbps), localised: "2 GB a day at
 * full speed, then up to 1 Mbps for the rest of the day." The API's English `fairUse` is not shown
 * as is, and no number is invented here.
 */
export function fairUseText(
  n: Pick<GhostNonstop, 'dailyMb' | 'throttleKbps'>,
  locale: GhostAppLocale,
  t: TFunction,
): string {
  return t('nonstop.fairUse', {
    daily: dataAmount(n.dailyMb, locale, t),
    speed: speedText(n.throttleKbps, locale, t),
  });
}
