/** Nonstop auto-extend from credit (opt-in, OFF by default): what the order screen shows. */
import type { GhostAutoExtend } from '@ghostbee/shared/ghost';

/** The extension runs about this long before the plan ends (GHOST_AUTO_EXTEND_LEAD_HOURS). */
export const LEAD_MS = 6 * 3600_000;

export interface AutoExtendView {
  mode: 'off' | 'on' | 'paused';
  /** Days of one extension (chosen, else the first offered). */
  days: number | null;
  /** When the next extension is due (endsAt − 6 h), ms; null when off / unknown / past. */
  nextAt: number | null;
  /** i18n key of the calm pause copy. */
  pauseKey: string | null;
  /** Offer "Top up" (paused for short credit). */
  topup: boolean;
}

export function autoExtendView(ae: GhostAutoExtend, now: number): AutoExtendView {
  const days = ae.days ?? ae.allowedDays[0] ?? null;
  if (ae.paused)
    return {
      mode: 'paused',
      days,
      nextAt: null,
      pauseKey: `autoExtend.paused.${ae.paused}`,
      topup: ae.paused === 'insufficient_credit',
    };
  if (!ae.on) return { mode: 'off', days, nextAt: null, pauseKey: null, topup: false };
  const ends = ae.endsAt ? Date.parse(ae.endsAt) : Number.NaN;
  const next = Number.isFinite(ends) ? ends - LEAD_MS : null;
  return {
    mode: 'on',
    days,
    nextAt: next !== null && next > now ? next : null,
    pauseKey: null,
    topup: false,
  };
}
