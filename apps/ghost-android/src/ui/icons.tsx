/**
 * Icons: Tabler outline icons (MIT, vendored as path data in @ghostbee/icons/tabler, stroke 1.5)
 * and the monochrome coin / network marks of @ghostbee/icons (Simple Icons CC0, web3icons MIT).
 * Drawn with react-native-svg: no icon font, no runtime icon package, no network. Monochrome:
 * pass the text colour of the row, or C.red for the selected / active state.
 *
 * Accessibility: hidden from TalkBack (the name is always next to the icon, or the control that
 * holds it has its own label).
 */
import { cryptoIcon, type IconDef, networkIcon } from '@ghostbee/icons';
import { TABLER, type TablerName } from '@ghostbee/icons/tabler';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useI18n } from '../state/i18n';
import { C } from './theme';

export type IconName = TablerName;

const HIDDEN = {
  accessible: false,
  importantForAccessibility: 'no-hide-descendants',
  accessibilityElementsHidden: true,
} as const;

/** Icons that point "forward" / "back": mirrored in RTL. */
const MIRROR: Partial<Record<IconName, IconName>> = {
  chevronRight: 'chevronLeft',
  chevronLeft: 'chevronRight',
  arrowRight: 'arrowLeft',
  arrowLeft: 'arrowRight',
};

export function Icon({
  name,
  size = 20,
  color = C.fg,
  strokeWidth = 1.5,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const { dir } = useI18n();
  const n = dir === 'rtl' ? (MIRROR[name] ?? name) : name;
  return (
    <View {...HIDDEN} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path
          d={TABLER[n]}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

function Mark({ icon, size, color }: { icon: IconDef; size: number; color: string }) {
  const line = icon.style === 'line';
  return (
    <Svg width={size} height={size} viewBox={icon.viewBox}>
      {icon.layers.map((l, i) => (
        <Path
          // biome-ignore lint/suspicious/noArrayIndexKey: static layer list
          key={i}
          d={l.d}
          fill={line ? 'none' : color}
          fillRule={l.fillRule}
          clipRule={l.fillRule}
          stroke={line ? color : undefined}
          strokeWidth={line ? 1.5 : undefined}
          strokeLinecap={line ? 'round' : undefined}
          strokeLinejoin={line ? 'round' : undefined}
        />
      ))}
    </Svg>
  );
}

/**
 * Token mark with a small network badge at the bottom end (USDT on TRON, USDT on TON…). The badge
 * is left out when the token is the network's own coin (BTC on Bitcoin, TON on TON, TRX on TRON)
 * or the network has no vendored mark.
 */
export function CoinMark({
  symbol,
  network,
  size = 24,
  color = C.fg,
}: {
  symbol: string;
  network?: string | null;
  size?: number;
  color?: string;
}) {
  const token = cryptoIcon(symbol);
  const net = networkIcon(network);
  const own = !net || net.id === token.id || (token.id === 'trx' && net.id === 'tron');
  const badge = Math.round(size * 0.55);
  return (
    <View {...HIDDEN} style={{ width: size + (own ? 0 : 4), height: size + (own ? 0 : 4) }}>
      <Mark icon={token} size={size} color={color} />
      {own ? null : (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            end: 0,
            width: badge + 4,
            height: badge + 4,
            borderRadius: (badge + 4) / 2,
            backgroundColor: C.bg,
            borderWidth: 1,
            borderColor: C.line2,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Mark icon={net!} size={badge - 2} color={C.muted} />
        </View>
      )}
    </View>
  );
}
