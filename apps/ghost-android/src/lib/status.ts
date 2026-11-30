/**
 * The header status line and the accent (`GET /ghost/status`). The state comes from the provider
 * side only (never the device): green "online" accent while the primary eSIM is `active`.
 */
import type { GhostStatusResponse } from '@ghostbee/shared/ghost';
import type { TFunction } from 'i18next';
import { dataAmount } from './format';
import type { GhostAppLocale } from './i18n-core';
import { planText } from './plan-label';

export type StatusEsim = NonNullable<GhostStatusResponse['esim']>;
export type AccentName = 'red' | 'green';

export const accentFor = (esim: Pick<StatusEsim, 'state'> | null | undefined): AccentName =>
  esim?.state === 'active' ? 'green' : 'red';

export type StatusKind = 'online' | 'ready' | 'installed' | 'depleted';

export interface StatusLine {
  kind: StatusKind;
  /** Visible text (the dot is drawn separately). */
  text: string;
  /** "Top up" action (depleted). */
  action: boolean;
}

/** Null when there is nothing to say (no eSIM, or expired). */
export function statusLine(
  esim: StatusEsim | null | undefined,
  locale: GhostAppLocale,
  t: TFunction,
  destination: (d: StatusEsim['destination']) => string,
): StatusLine | null {
  if (!esim) return null;
  switch (esim.state) {
    case 'active': {
      const plan =
        esim.planKind === 'daily' && esim.dailyMb
          ? t('status.nonstopDaily', { daily: dataAmount(esim.dailyMb, locale, t) })
          : dataAmount(esim.dataTotalMb, locale, t);
      return {
        kind: 'online',
        text: t('status.online', {
          plan: `${destination(esim.destination)} · ${plan}`,
          left: dataAmount(Math.max(0, esim.dataLeftMb), locale, t),
        }),
        action: false,
      };
    }
    case 'ready':
      return { kind: 'ready', text: t('status.ready'), action: false };
    case 'installed':
      return { kind: 'installed', text: t('status.installed'), action: false };
    case 'depleted':
      return { kind: 'depleted', text: t('status.depleted'), action: true };
    default:
      return null;
  }
}

/** How often the header refreshes while the app is in the foreground. */
export const STATUS_REFRESH_MS = 5 * 60_000;

export { planText };
