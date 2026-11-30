/** QR code (react-native-svg), dark modules on white with a quiet zone: wallets scan it reliably. */
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { qrPath } from '../lib/qr';

export function Qr({ value, size = 232, label }: { value: string; size?: number; label: string }) {
  const q = useMemo(() => qrPath(value), [value]);
  const quiet = 4;
  const n = q.size + quiet * 2;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ alignSelf: 'center' }}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Rect x={0} y={0} width={n} height={n} fill="#FFFFFF" />
        <Path d={q.d} fill="#07080A" transform={`translate(${quiet} ${quiet})`} />
      </Svg>
    </View>
  );
}
