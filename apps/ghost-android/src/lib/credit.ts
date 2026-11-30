/** Prepaid credit (ADR 0135 amendment 2026-11-29): top-up suggestions and limits, no network. */

/** Top-up limits (owner 2026-11-29: €25 to €2,000 a top-up, balance up to €2,500). */
export interface CreditLimits {
  minTopupCents: number;
  maxTopupCents: number;
  /** Preset chips. */
  presetsCents: number[];
  maxBalanceCents: number;
}

/** Defaults when an older response has no limits of its own (the owner's numbers). */
export const DEFAULT_CREDIT_LIMITS: CreditLimits = {
  minTopupCents: 2500,
  maxTopupCents: 200_000,
  presetsCents: [2500, 5000, 10000, 25000, 50000, 100000, 200000],
  maxBalanceCents: 250_000,
};

/**
 * Reads the credit limits of `GET /ghost/plans` `credit` or `GET /ghost/credit` `limits`:
 * `minTopupCents / maxTopupCents / presetsCents / maxBalanceCents`, or the older
 * `topupAmountsCents` (presets; min and max taken from them).
 */
export function creditLimits(x: unknown): CreditLimits {
  const o = (x ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const list = (v: unknown) =>
    Array.isArray(v) ? v.map(Number).filter((n) => Number.isFinite(n) && n > 0) : null;
  const presets = (
    list(o.presetsCents) ??
    list(o.topupAmountsCents) ??
    DEFAULT_CREDIT_LIMITS.presetsCents
  )
    .slice()
    .sort((a, b) => a - b);
  return {
    minTopupCents: num(o.minTopupCents) ?? presets[0] ?? DEFAULT_CREDIT_LIMITS.minTopupCents,
    maxTopupCents:
      num(o.maxTopupCents) ?? presets[presets.length - 1] ?? DEFAULT_CREDIT_LIMITS.maxTopupCents,
    presetsCents: presets,
    maxBalanceCents: num(o.maxBalanceCents) ?? DEFAULT_CREDIT_LIMITS.maxBalanceCents,
  };
}

/** What can still be added now: max balance − balance − unpaid top-ups (never below 0). */
export const headroom = (l: CreditLimits, balanceCents: number, pendingCents: number) =>
  Math.max(0, l.maxBalanceCents - balanceCents - pendingCents);

export type TopupProblem = 'whole' | 'min' | 'max' | 'headroom';

/** Why `amountCents` can't be topped up now, or null when it can. Whole euros only. */
export function topupProblem(
  amountCents: number,
  l: CreditLimits,
  balanceCents: number,
  pendingCents: number,
): TopupProblem | null {
  if (!Number.isInteger(amountCents) || amountCents % 100 !== 0) return 'whole';
  if (amountCents < l.minTopupCents) return 'min';
  if (amountCents > l.maxTopupCents) return 'max';
  if (amountCents > headroom(l, balanceCents, pendingCents)) return 'headroom';
  return null;
}

/** Arabic-Indic, Persian, Devanagari, Bengali and full-width digits → 0-9 (keyboards type them). */
export function latinDigits(s: string): string {
  return s.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\uFF10-\uFF19]/g, (c) => {
    const x = c.charCodeAt(0);
    for (const zero of [0x0660, 0x06f0, 0x0966, 0x09e6, 0xff10])
      if (x >= zero && x <= zero + 9) return String(x - zero);
    return c;
  });
}

/**
 * "Other amount" text → cents: whole euros only, digits in any of the keyboard scripts above.
 * Null when empty; NaN for anything else ("12.5", "25,00", "€25", "1 000"): the screen says
 * "Whole euros only" instead of guessing (stripping "12.5" would make it €125).
 */
export function parseEuros(text: string): number | null {
  const t = latinDigits(text).trim();
  if (!t) return null;
  if (!/^\d{1,7}$/.test(t)) return Number.NaN;
  return Number(t) * 100;
}

/** Balance and unpaid top-ups now, for the balance-limit headroom of a suggestion. */
export interface CreditNow {
  balanceCents: number;
  pendingCents: number;
}

/**
 * The top-up to suggest when credit is short: the smallest preset that covers the shortfall,
 * else the shortfall itself rounded up to whole euros (at least the minimum, at most the
 * maximum). Never a combined payment.
 *
 * With `now` (balance + unpaid top-ups) it also respects the balance limit: only an amount the
 * API accepts (≤ headroom). Null when nothing is short, or when no allowed top-up covers it
 * (see `topupLimitReached`).
 */
export function suggestTopup(
  shortCents: number,
  l: CreditLimits | readonly number[],
  now?: CreditNow,
): number | null {
  const lim = Array.isArray(l) ? creditLimits({ topupAmountsCents: l }) : (l as CreditLimits);
  if (shortCents <= 0) return null;
  const cap = Math.min(
    lim.maxTopupCents,
    now ? headroom(lim, now.balanceCents, now.pendingCents) : Number.POSITIVE_INFINITY,
  );
  const preset = lim.presetsCents.find((a) => a >= shortCents && a <= cap);
  if (preset) return preset;
  const euros = Math.max(lim.minTopupCents, Math.ceil(shortCents / 100) * 100);
  if (euros <= cap) return euros;
  // Without a known balance, keep the old behaviour (the top-up screen checks the limit).
  return now ? null : lim.maxTopupCents;
}

/** Credit is short, but the balance limit leaves no top-up that would cover it. */
export const topupLimitReached = (shortCents: number, l: CreditLimits, now: CreditNow) =>
  shortCents > 0 && suggestTopup(shortCents, l, now) === null;

/** Short amount when paying `totalCents` from `balanceCents` (0 when it covers it). */
export const shortBy = (totalCents: number, balanceCents: number) =>
  Math.max(0, totalCents - balanceCents);

/** `409 insufficient_credit` details (`reason: ghost_credit`). */
export function insufficientCredit(
  e: unknown,
): { shortCents: number; balanceCents: number } | null {
  const x = e as { status?: number; code?: string; details?: Record<string, unknown> } | null;
  if (x?.code !== 'insufficient_credit') return null;
  const short = Number(x.details?.shortCents);
  return {
    shortCents: Number.isFinite(short) ? short : 0,
    balanceCents: Number(x.details?.balanceCents) || 0,
  };
}

/** `422 validation_failed` of a top-up amount (`body.amountCents: out_of_range | whole_euros`). */
export function topupAmountError(
  e: unknown,
  amountCents: number,
): { problem: 'whole' | 'min' | 'max'; minTopupCents?: number; maxTopupCents?: number } | null {
  const x = e as { code?: string; details?: Record<string, unknown> } | null;
  const f = x?.code === 'validation_failed' ? x.details?.['body.amountCents'] : null;
  if (!Array.isArray(f)) return null;
  const min = Number(x?.details?.minTopupCents) || undefined;
  const max = Number(x?.details?.maxTopupCents) || undefined;
  if (f.includes('whole_euros'))
    return { problem: 'whole', minTopupCents: min, maxTopupCents: max };
  if (f.includes('out_of_range'))
    return {
      problem: min !== undefined && amountCents < min ? 'min' : 'max',
      minTopupCents: min,
      maxTopupCents: max,
    };
  return null;
}

/** `crypto_unavailable` with `reason: below_minimum` (`asset`, `minOrderEurCents`), else null. */
export function belowMinimum(
  e: unknown,
): { asset: string | null; minOrderEurCents: number } | null {
  const x = e as { code?: string; details?: Record<string, unknown> } | null;
  if (x?.code !== 'crypto_unavailable' || x.details?.reason !== 'below_minimum') return null;
  return {
    asset: typeof x.details.asset === 'string' ? x.details.asset : null,
    minOrderEurCents: Number(x.details.minOrderEurCents) || 0,
  };
}
