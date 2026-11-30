/**
 * GhostBee (Android). Boot: read the stored session token and language (Keystore-encrypted),
 * set the layout direction, then show the first screen. No analytics, no crash reporting, no push,
 * no network call except the Ghost API and the update check (ghostbee.io/download/latest.json).
 */
import { loadCountryNames } from '@ghostbee/i18n/country-names';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useMemo, useState } from 'react';
import { Animated, Pressable, StatusBar, View } from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { type GhostAppLocale, isAppLocale, pickLocale } from './lib/i18n-core';
import type { StoredSession } from './lib/session-store';
import { accentFor } from './lib/status';
import { loadLocaleChoice, sessionStore } from './platform/storage';
import {
  AccountTab,
  DeleteScreen,
  ReauthScreen,
  RotateScreen,
  SettingsTab,
} from './screens/account';
import { CreditScreen, TopupScreen } from './screens/credit';
import {
  HandleScreen,
  PasskeySetupScreen,
  PhraseScreen,
  RestoreScreen,
  SignupScreen,
  WelcomeScreen,
} from './screens/onboarding';
import { EsimsTab, OrderScreen } from './screens/orders';
import { CheckPhraseScreen } from './screens/phrase-check';
import { CheckoutScreen, DestinationScreen, NonstopScreen, PlansTab } from './screens/plans';
import { WallpapersScreen } from './screens/wallpapers';
import { AccentProvider, useAccent, useAccentFade } from './state/accent';
import { applyDirection, I18nProvider, useI18n } from './state/i18n';
import { NavProvider, type Route, type Tab, useNav } from './state/nav';
import { PlansProvider } from './state/plans';
import { SessionProvider, useSession } from './state/session';
import { StatusProvider, useStatus } from './state/status';
import { UpdateProvider } from './state/update';
import { Icon, type IconName } from './ui/icons';
import { Brackets, Label } from './ui/kit';
import { StatusFrame } from './ui/status-line';
import { C, S } from './ui/theme';
import { UpdateSheet } from './ui/update-sheet';

void SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * DEMO mode (dev builds only, platform/api.ts): the "DEMO — not a real payment" strip above every
 * screen. Same literal guard as platform/api.ts, so a release build has neither the strip nor
 * src/demo.
 */
const DemoFrame =
  __DEV__ && process.env.EXPO_PUBLIC_GHOST_DEMO === '1'
    ? (require('./demo/banner') as typeof import('./demo/banner')).DemoFrame
    : null;

function deviceLocaleTags(): string[] {
  try {
    return [Intl.DateTimeFormat().resolvedOptions().locale];
  } catch {
    return [];
  }
}

export default function App() {
  const [boot, setBoot] = useState<{
    session: StoredSession | null;
    locale: GhostAppLocale;
  } | null>(null);
  useEffect(() => {
    void (async () => {
      const [session, saved] = await Promise.all([sessionStore.load(), loadLocaleChoice()]);
      const locale = isAppLocale(saved) ? saved : pickLocale(deviceLocaleTags());
      applyDirection(locale);
      await loadCountryNames(locale);
      setBoot({ session, locale });
      void SplashScreen.hideAsync().catch(() => {});
    })();
  }, []);
  if (!boot) return <View style={{ flex: 1, backgroundColor: C.bg }} />;
  const initial: Route = boot.session ? { name: 'tabs', tab: 'plans' } : { name: 'welcome' };
  return (
    <SafeAreaProvider style={{ backgroundColor: C.bg }}>
      <StatusBar barStyle="light-content" />
      <I18nProvider initial={boot.locale}>
        <SessionProvider initial={boot.session}>
          <PlansProvider>
            <StatusProvider>
              <Accented>
                <UpdateProvider>
                  <NavProvider initial={initial}>
                    {DemoFrame ? (
                      <DemoFrame>
                        <StatusFrame>
                          <Router />
                        </StatusFrame>
                      </DemoFrame>
                    ) : (
                      <StatusFrame>
                        <Router />
                      </StatusFrame>
                    )}
                    <UpdateSheet />
                  </NavProvider>
                </UpdateProvider>
              </Accented>
            </StatusProvider>
          </PlansProvider>
        </SessionProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}

/** Green accent while the primary eSIM is online (lib/status.ts accentFor). */
function Accented({ children }: { children: React.ReactNode }) {
  const { esim } = useStatus();
  return <AccentProvider name={accentFor(esim)}>{children}</AccentProvider>;
}

const PUBLIC_ROUTES = new Set<Route['name']>(['welcome', 'handle', 'phrase', 'signup', 'restore']);

function Router() {
  const nav = useNav();
  const { session } = useSession();
  const { locale } = useI18n();
  const r = nav.route;

  // Signed out (sign-out, deletion, a 401): back to the start, stack cleared.
  useEffect(() => {
    if (!session && !PUBLIC_ROUTES.has(r.name)) nav.reset({ name: 'welcome' });
  }, [session, r.name, nav]);
  useEffect(() => {
    void loadCountryNames(locale);
  }, [locale]);

  // `key` remounts a screen when its route changes (fresh state, title focus for TalkBack).
  const key = `${nav.depth}:${r.name}:${'tab' in r ? r.tab : ''}:${'id' in r ? r.id : ''}`;
  let screen: React.ReactNode;
  switch (r.name) {
    case 'welcome':
      screen = <WelcomeScreen key={key} />;
      break;
    case 'handle':
      screen = <HandleScreen key={key} error={r.error} words={r.words} checked={r.checked} />;
      break;
    case 'phrase':
      screen = <PhraseScreen key={key} handle={r.handle} />;
      break;
    case 'signup':
      screen = <SignupScreen key={key} handle={r.handle} words={r.words} checked={r.checked} />;
      break;
    case 'restore':
      screen = <RestoreScreen key={key} />;
      break;
    case 'passkeySetup':
      screen = <PasskeySetupScreen key={key} />;
      break;
    case 'tabs':
      screen = <Tabs key={key} tab={r.tab} />;
      break;
    case 'destination':
      screen = <DestinationScreen key={key} id={r.id} />;
      break;
    case 'checkout':
      screen = (
        <CheckoutScreen key={key} destinationId={r.destinationId} planId={r.planId} days={r.days} />
      );
      break;
    case 'nonstop':
      screen = <NonstopScreen key={key} id={r.id} />;
      break;
    case 'credit':
      screen = <CreditScreen key={key} />;
      break;
    case 'topup':
      screen = <TopupScreen key={key} amountCents={r.amountCents} />;
      break;
    case 'order':
      screen = <OrderScreen key={key} id={r.id} initial={r.initial} />;
      break;
    case 'rotate':
      screen = <RotateScreen key={key} />;
      break;
    case 'checkPhrase':
      screen = <CheckPhraseScreen key={key} />;
      break;
    case 'reauth':
      screen = <ReauthScreen key={key} next={r.next} />;
      break;
    case 'delete':
      screen = <DeleteScreen key={key} />;
      break;
    case 'wallpapers':
      screen = <WallpapersScreen key={key} />;
      break;
  }
  return <View style={{ flex: 1, backgroundColor: C.bg }}>{screen}</View>;
}

const TABS: Tab[] = ['plans', 'esims', 'account', 'settings'];
const TAB_ICONS: Record<Tab, IconName> = {
  plans: 'world',
  esims: 'deviceSim',
  account: 'user',
  settings: 'settings',
};

function Tabs({ tab }: { tab: Tab }) {
  const nav = useNav();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  // The tab bar takes the bottom inset; the screens above it get none.
  const above = useMemo(() => ({ ...insets, bottom: 0 }), [insets]);
  return (
    <View style={{ flex: 1 }}>
      <SafeAreaInsetsContext.Provider value={above}>
        <View style={{ flex: 1 }}>
          {tab === 'plans' ? (
            <PlansTab />
          ) : tab === 'esims' ? (
            <EsimsTab />
          ) : tab === 'account' ? (
            <AccountTab />
          ) : (
            <SettingsTab />
          )}
        </View>
      </SafeAreaInsetsContext.Provider>
      <View
        accessibilityRole="tablist"
        accessibilityLabel={t('nav.label')}
        style={{
          flexDirection: 'row',
          borderTopWidth: 1,
          borderTopColor: C.line,
          backgroundColor: C.panel,
          paddingBottom: insets.bottom,
        }}
      >
        {TABS.map((k) => (
          <TabButton
            key={k}
            icon={TAB_ICONS[k]}
            label={t(`nav.${k}`)}
            selected={tab === k}
            onPress={() => tab !== k && nav.replace({ name: 'tabs', tab: k })}
          />
        ))}
      </View>
    </View>
  );
}

function TabButton({
  label,
  icon,
  selected,
  onPress,
}: {
  label: string;
  icon: IconName;
  selected: boolean;
  onPress: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const A = useAccent();
  const fade = useAccentFade('accent');
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        flex: 1,
        minHeight: 56,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: S.xs,
      }}
    >
      {focused ? <Brackets color={A.accent} width={2} size={12} inset={-4} /> : null}
      <Animated.View
        style={{
          position: 'absolute',
          top: 0,
          width: 24,
          height: 2,
          backgroundColor: selected ? fade : 'transparent',
        }}
      />
      <Icon name={icon} size={22} color={selected ? A.accent : C.dim} />
      <Label
        color={selected ? C.fg : C.dim}
        style={{ fontSize: 11, letterSpacing: 0.5, marginTop: 2 }}
      >
        {label}
      </Label>
    </Pressable>
  );
}
