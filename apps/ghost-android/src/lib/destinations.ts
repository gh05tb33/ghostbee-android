/** Search, filter and naming of the `/ghost/plans` destinations (localised names, no network). */

import { ALIASES } from '@ghostbee/catalog/aliases';
import { countryName, type RegionNames, regionName } from '@ghostbee/i18n/names';
import type { GhostDestination } from '@ghostbee/shared/ghost';
import type { GhostAppLocale } from './i18n-core';

export type KindFilter = 'all' | 'country' | 'region';

/** `c:es` → `es`, `r:eu` → `eu`. */
export const codeOf = (id: string) => id.replace(/^[a-z]:/, '');

export function destinationLabel(
  d: Pick<GhostDestination, 'id' | 'kind' | 'name'>,
  locale: GhostAppLocale,
  regions?: RegionNames | null,
): string {
  const code = codeOf(d.id);
  return d.kind === 'region'
    ? regionName(code, locale, d.name, regions)
    : countryName(code, locale, d.name);
}

/** Accent- and case-insensitive key for matching ("Türkiye" ~ "turkiye"). */
export const searchKey = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export interface Listed {
  d: GhostDestination;
  label: string;
  fromCents: number;
}

/** Filtered, matched and sorted (countries A–Z by label, regions first when shown together). */
export function listDestinations(
  all: readonly GhostDestination[],
  opts: { query: string; kind: KindFilter; label: (d: GhostDestination) => string },
): Listed[] {
  const q = searchKey(opts.query);
  const out: Listed[] = [];
  for (const d of all) {
    if (opts.kind !== 'all' && d.kind !== opts.kind) continue;
    const label = opts.label(d);
    if (
      q &&
      !searchKey(label).includes(q) &&
      !searchKey(d.name).includes(q) &&
      codeOf(d.id) !== q &&
      // English names and common alternates: Turkey → Türkiye, USA / America, UK / Britain…
      !(ALIASES[d.id] ?? []).some((a) => searchKey(a).startsWith(q))
    )
      continue;
    // Nonstop-only destinations (no data plans): the shortest Nonstop length's price.
    const prices = d.plans.length
      ? d.plans.map((p) => p.prices.EUR)
      : (d.nonstop?.plans ?? []).map((p) => p.prices.EUR);
    const fromCents = prices.length ? Math.min(...prices) : 0;
    out.push({ d, label, fromCents });
  }
  return out.sort((a, b) =>
    a.d.kind === b.d.kind ? a.label.localeCompare(b.label) : a.d.kind === 'region' ? -1 : 1,
  );
}

/** Region codes that cover the whole world (`r:glb` Global, `r:glp` Global Plus). */
export const GLOBAL_CODES: ReadonlySet<string> = new Set(['glb', 'glp']);
export const isGlobal = (d: Pick<GhostDestination, 'id' | 'kind'>) =>
  d.kind === 'region' && GLOBAL_CODES.has(codeOf(d.id));

export interface Sections {
  /** Global first (the hero card), cheapest first. */
  global: Listed[];
  /** Regional packages, A–Z (or the API's order). */
  regions: Listed[];
  /** Destinations that sell Nonstop (API `featured` order, else every one with `nonstop`). */
  nonstop: Listed[];
  /** Countries, A–Z by the localised name (below a "Countries" header). */
  countries: Listed[];
}

/** `GhostPlansResponse.featured` (display order from the API), typed loosely on purpose. */
export interface FeaturedGroups {
  groups: readonly { key: string; destinationIds: readonly string[] }[];
}

/**
 * The Plans tab order (owner 2026-11-29): Global, regions, Nonstop, countries. Uses the API's
 * `featured` groups when the response has them (regions in its order, countries re-sorted by the
 * localised name); otherwise derives the groups from the destination kinds.
 */
export function sectionDestinations(
  all: readonly GhostDestination[],
  label: (d: GhostDestination) => string,
  featured?: FeaturedGroups | null,
): Sections {
  const listed = listDestinations(all, { query: '', kind: 'all', label });
  const byId = new Map(listed.map((x) => [x.d.id, x]));
  const group = (key: string) => {
    const ids = featured?.groups.find((g) => g.key === key)?.destinationIds;
    return ids ? ids.map((id) => byId.get(id)).filter((x): x is Listed => !!x) : null;
  };
  const global =
    group('global') ??
    listed.filter((x) => isGlobal(x.d)).sort((a, b) => a.fromCents - b.fromCents);
  const regions = group('regions') ?? listed.filter((x) => x.d.kind === 'region' && !isGlobal(x.d));
  const countries = (group('countries') ?? listed.filter((x) => x.d.kind === 'country')).sort(
    (a, b) => a.label.localeCompare(b.label),
  );
  const nonstop = group('nonstop') ?? listed.filter((x) => x.d.nonstop);
  return { global, regions, nonstop: nonstop.filter((x) => x.d.nonstop), countries };
}
