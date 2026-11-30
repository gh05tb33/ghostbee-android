/**
 * The slim status line at the top (under the DEMO strip): "● ONLINE · Spain · 5 GB · 3.2 GB
 * left" while the primary eSIM is active (in the green accent), "○ READY TO INSTALL",
 * "INSTALLED · waiting for first connection", "DEPLETED · Top up"; nothing without an eSIM.
 * It takes the status-bar inset itself and gives the screens below a top inset of 0. Tapping it
 * opens that eSIM; "Top up" opens its destination to buy more.
 */
import { type ReactNode, useMemo } from 'react';
import { Animated, Pressable, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { statusLine } from '../lib/status';
import { useDestinationLabel } from '../screens/plans';
import { useAccentFade } from '../state/accent';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { useStatus } from '../state/status';
import { Label } from './kit';
import { C, S } from './theme';

export function StatusFrame({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const below = useMemo(() => ({ ...insets, top: 0 }), [insets]);
  const { esim } = useStatus();
  const { t, locale } = useI18n();
  const nav = useNav();
  const label = useDestinationLabel();
  const accent = useAccentFade('accent');
  const line = statusLine(esim, locale, t, (d) =>
    label({ id: d.id, kind: d.id.startsWith('r:') ? 'region' : 'country', name: d.name }),
  );
  if (!line || !esim) return <>{children}</>;
  const online = line.kind === 'online';
  const open = () =>
    line.action
      ? nav.push({ name: 'destination', id: esim.destination.id })
      : nav.push({ name: 'order', id: esim.orderId });
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={line.text}
        accessibilityHint={line.action ? t('status.topupHint') : t('status.openHint')}
        onPress={open}
        // 40 dp line + 8 dp below = a 48 dp target without a taller bar.
        hitSlop={{ bottom: 8 }}
        style={{ paddingTop: insets.top, backgroundColor: C.panel }}
      >
        <Animated.View
          style={{
            minHeight: 40,
            flexDirection: 'row',
            alignItems: 'center',
            gap: S.sm,
            paddingHorizontal: S.lg,
            paddingVertical: S.xs,
            borderBottomWidth: 1,
            borderBottomColor: online ? accent : C.line,
          }}
        >
          <Animated.View
            importantForAccessibility="no-hide-descendants"
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              borderWidth: 1.5,
              borderColor: online ? accent : line.kind === 'depleted' ? C.red : C.muted,
              backgroundColor: online ? accent : 'transparent',
            }}
          />
          <View style={{ flex: 1 }}>
            <Label
              color={online ? undefined : line.kind === 'depleted' ? C.red : C.muted}
              style={online ? { color: C.fg } : undefined}
            >
              {line.text}
            </Label>
          </View>
        </Animated.View>
      </Pressable>
      <SafeAreaInsetsContext.Provider value={below}>{children}</SafeAreaInsetsContext.Provider>
    </View>
  );
}
