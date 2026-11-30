/** One label for any plan: "5 GB, 30 days" or "Nonstop · 2 GB a day · 7 days". */
import type { TFunction } from 'i18next';
import { dataAmount, days } from './format';
import type { GhostAppLocale } from './i18n-core';

export interface PlanShape {
  kind?: 'data' | 'daily';
  dataMb: number;
  days: number;
  dailyMb?: number | null;
}

export function planText(p: PlanShape, locale: GhostAppLocale, t: TFunction): string {
  if (p.kind === 'daily' && p.dailyMb)
    return t('plans.nonstopPlan', {
      daily: dataAmount(p.dailyMb, locale, t),
      days: days(p.days, t),
    });
  return t('plans.plan', { data: dataAmount(p.dataMb, locale, t), days: days(p.days, t) });
}
