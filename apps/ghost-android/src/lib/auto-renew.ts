/** Data-plan auto-renew from credit (opt-in, OFF by default): what the eSIM screen shows. */
import type { GhostAutoRenew, GhostAutoRenewMode } from '@ghostbee/shared/ghost';

export const RENEW_MODES: readonly GhostAutoRenewMode[] = ['data', 'expiry', 'either'];

export interface AutoRenewView {
  mode: 'off' | 'on' | 'paused';
  /** i18n key of the calm pause copy. */
  pauseKey: string | null;
  /** The action that fixes the pause. */
  action: 'topup' | 'turnOnAgain' | 'newPlan' | null;
  /** Next expiry check (modes expiry / either), ms, in the future only. */
  nextAt: number | null;
  /** "Renewals in the last 30 days: 1 of 3". */
  count: number;
  max: number;
  windowDays: number;
}

export function autoRenewView(ar: GhostAutoRenew, now: number): AutoRenewView {
  const base = {
    count: ar.renewals.count,
    max: ar.renewals.max,
    windowDays: ar.renewals.windowDays,
  };
  if (ar.paused)
    return {
      ...base,
      mode: 'paused',
      pauseKey: `autoRenew.paused.${ar.paused}`,
      action:
        ar.paused === 'insufficient_credit'
          ? 'topup'
          : ar.paused === 'cap_reached'
            ? 'turnOnAgain'
            : ar.paused === 'plan_unavailable'
              ? 'newPlan'
              : null,
      nextAt: null,
    };
  if (!ar.on) return { ...base, mode: 'off', pauseKey: null, action: null, nextAt: null };
  const next = ar.nextCheck ? Date.parse(ar.nextCheck) : Number.NaN;
  return {
    ...base,
    mode: 'on',
    pauseKey: null,
    action: null,
    nextAt: ar.mode !== 'data' && Number.isFinite(next) && next > now ? next : null,
  };
}
