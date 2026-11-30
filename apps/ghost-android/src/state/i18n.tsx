/**
 * Language context: the ghostApp namespace (lib/i18n-core), the chosen locale (stored in
 * expo-secure-store), its fonts and direction. RTL: I18nManager.forceRTL from the registry `dir`;
 * Android applies a direction change on the next start (Settings says so).
 */
import type { TFunction } from 'i18next';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { I18nManager } from 'react-native';
import { createAppI18n, dirOf, type GhostAppLocale, intlOf, NS } from '../lib/i18n-core';
import { saveLocaleChoice } from '../platform/storage';
import { type Fonts, fontsFor } from '../ui/theme';

export interface I18nValue {
  locale: GhostAppLocale;
  t: TFunction;
  intl: string;
  dir: 'ltr' | 'rtl';
  /** The running layout direction differs from the language's (until the app restarts). */
  dirPending: boolean;
  fonts: Fonts;
  setLocale: (l: GhostAppLocale) => void;
}

const Ctx = createContext<I18nValue | null>(null);

export function applyDirection(locale: GhostAppLocale): void {
  const rtl = dirOf(locale) === 'rtl';
  I18nManager.allowRTL(true);
  I18nManager.swapLeftAndRightInRTL(true);
  if (I18nManager.isRTL !== rtl) I18nManager.forceRTL(rtl);
}

export function I18nProvider({
  initial,
  children,
}: {
  initial: GhostAppLocale;
  children: ReactNode;
}) {
  const [locale, setLocaleState] = useState(initial);
  const instance = useMemo(() => createAppI18n(initial), [initial]);
  const setLocale = useCallback(
    (l: GhostAppLocale) => {
      void instance.changeLanguage(l);
      setLocaleState(l);
      applyDirection(l);
      void saveLocaleChoice(l);
    },
    [instance],
  );
  const value = useMemo<I18nValue>(() => {
    const dir = dirOf(locale);
    return {
      locale,
      t: instance.getFixedT(locale, NS) as unknown as TFunction,
      intl: intlOf(locale),
      dir,
      dirPending: I18nManager.isRTL !== (dir === 'rtl'),
      fonts: fontsFor(locale),
      setLocale,
    };
  }, [locale, instance, setLocale]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}
