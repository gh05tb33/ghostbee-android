/**
 * DEMO mode only: a persistent red strip at the top of every screen ("DEMO — not a real payment"),
 * so a screenshot can never pass for real payment details. It takes the status-bar inset itself
 * and gives the screens below a top inset of 0 (their own padding stays as designed).
 *
 * The strip text lives here, not in the shipped `ghostApp` catalogs: release bundles must not
 * contain any "DEMO —" string (this folder is not in a release bundle).
 */
import { type ReactNode, useMemo } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { GhostAppLocale } from '../lib/i18n-core';
import { useI18n } from '../state/i18n';
import { Txt } from '../ui/kit';
import { C, S } from '../ui/theme';

/** "DEMO — not a real payment" in the 10 app locales (demo only, so hard-coded). */
export const DEMO_BANNER: Record<GhostAppLocale, string> = {
  en: 'DEMO — not a real payment',
  zh: 'DEMO — 不是真实付款',
  hi: 'DEMO — यह असली भुगतान नहीं है',
  es: 'DEMO — no es un pago real',
  ar: 'DEMO — ليست عملية دفع حقيقية',
  fr: 'DEMO — ce n’est pas un vrai paiement',
  bn: 'DEMO — এটি আসল পেমেন্ট নয়',
  pt: 'DEMO — não é um pagamento real',
  de: 'DEMO — keine echte Zahlung',
  ru: 'DEMO — это не настоящий платёж',
};

export function DemoFrame({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const insets = useSafeAreaInsets();
  const below = useMemo(() => ({ ...insets, top: 0 }), [insets]);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View
        accessible
        accessibilityRole="text"
        style={{
          backgroundColor: C.red,
          paddingTop: insets.top + S.xs,
          paddingBottom: S.xs,
          paddingHorizontal: S.lg,
        }}
      >
        <Txt v="label" color={C.onRed} center numberOfLines={1} adjustsFontSizeToFit>
          {DEMO_BANNER[locale] ?? DEMO_BANNER.en}
        </Txt>
      </View>
      <SafeAreaInsetsContext.Provider value={below}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  );
}
