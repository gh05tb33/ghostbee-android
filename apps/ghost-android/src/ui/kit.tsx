/**
 * UI primitives in the ghostbee.io HUD language: terminal panels, corner brackets that "lock
 * on" to the focused / pressed control, mono labels, one red accent. Every control is a real
 * accessible element (role, label, state), at least 48 dp tall, and shows the red brackets when it
 * has keyboard / switch-access focus.
 */
import { type ComponentRef, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  type PressableStateCallbackType,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keepUnits } from '../lib/format';
import { openAppSettings } from '../platform/secure';
import { useAccent } from '../state/accent';
import { useI18n } from '../state/i18n';
import { useNav } from '../state/nav';
import { Icon, type IconName } from './icons';
import { C, CORNER, S, TOUCH, textStyle, type Variant } from './theme';

/* ------------------------------------------------------------------ text */

/**
 * Text in the app's type scale. Inside a control (Pressable) every Txt is either one line
 * (`numberOfLines`) or marked `wrap`: longer text that may wrap at word boundaries
 * (test/labels.test.ts checks it). Short labels go through `Label` (one line, shrinks to 85 %).
 */
export function Txt({
  v = 'body',
  color,
  tabular,
  center,
  wrap: _wrap,
  style,
  ...rest
}: TextProps & {
  v?: Variant;
  color?: string;
  tabular?: boolean;
  center?: boolean;
  /** Intentional multi-line text inside a control (wraps between words, never hyphenated). */
  wrap?: boolean;
}) {
  const { fonts, dir } = useI18n();
  const s: TextStyle[] = [textStyle(v, fonts), { writingDirection: dir }];
  if (color) s.push({ color });
  if (tabular) s.push({ fontVariant: ['tabular-nums'] });
  if (center) s.push({ textAlign: 'center' });
  return <Text android_hyphenationFrequency="none" {...rest} style={[s, style]} />;
}

/** Shrink limit for one-line labels that don't fit (owner rule 2026-11-29: never break a word). */
export const MIN_FONT_SCALE = 0.85;

/**
 * A short label (button, chip, tab, segment, badge): always ONE line, never broken inside a word.
 * The control grows to fit it; when the space is fixed it shrinks to at most 85 %.
 */
export function Label({
  children,
  v = 'label',
  color,
  tabular,
  style,
  ...rest
}: Omit<TextProps, 'numberOfLines'> & {
  children: ReactNode;
  v?: Variant;
  color?: string;
  tabular?: boolean;
}) {
  return (
    <Txt
      v={v}
      color={color}
      tabular={tabular}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={MIN_FONT_SCALE}
      style={style}
      {...rest}
    >
      {children}
    </Txt>
  );
}

/* ------------------------------------------------------------------ brackets */

/** Four L-shaped corners (the site's `.hud` / `.lock`). */
export function Brackets({
  color = C.muted,
  size = CORNER,
  inset = 0,
  width = 1,
}: {
  color?: string;
  size?: number;
  inset?: number;
  width?: number;
}) {
  const base: ViewStyle = { position: 'absolute', width: size, height: size, borderColor: color };
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { margin: -inset }]}>
      <View style={[base, { top: 0, start: 0, borderTopWidth: width, borderStartWidth: width }]} />
      <View style={[base, { top: 0, end: 0, borderTopWidth: width, borderEndWidth: width }]} />
      <View
        style={[base, { bottom: 0, start: 0, borderBottomWidth: width, borderStartWidth: width }]}
      />
      <View
        style={[base, { bottom: 0, end: 0, borderBottomWidth: width, borderEndWidth: width }]}
      />
    </View>
  );
}

/** Focus/press state for any Pressable: red lock-on brackets. */
function useFocusRing() {
  const [focused, setFocused] = useState(false);
  return {
    focused,
    onFocus: useCallback(() => setFocused(true), []),
    onBlur: useCallback(() => setFocused(false), []),
  };
}

/* ------------------------------------------------------------------ panels */

export function Hud({
  children,
  eye,
  style,
}: {
  children: ReactNode;
  eye?: boolean;
  style?: ViewStyle;
}) {
  const A = useAccent();
  return (
    <View
      style={[
        {
          backgroundColor: C.panel,
          borderWidth: 1,
          borderColor: eye ? C.line2 : C.line,
          padding: S.lg,
          gap: S.md,
        },
        eye && { borderTopColor: A.accent, borderTopWidth: 2 },
        style,
      ]}
    >
      <Brackets />
      {children}
    </View>
  );
}

/** Terminal panel: bar with the red "eye" square, a label, a selectable mono value. */
export function Term({
  label,
  value,
  big,
  prompt,
  action,
  accessibilityLabel,
}: {
  label: string;
  value: string;
  big?: boolean;
  prompt?: boolean;
  action?: ReactNode;
  accessibilityLabel?: string;
}) {
  const A = useAccent();
  return (
    <View style={styles.term}>
      <View style={styles.termBar} importantForAccessibility="no-hide-descendants">
        <View style={[styles.termDot, { backgroundColor: A.accent, borderColor: A.accent }]} />
        <View style={styles.termDot} />
        <View style={styles.termDot} />
      </View>
      <View style={{ padding: S.md, gap: S.sm }}>
        <Txt v="label">{label}</Txt>
        <Txt
          v={big ? 'codeLg' : 'code'}
          selectable
          tabular
          accessibilityLabel={accessibilityLabel ?? `${label}: ${value}`}
          style={{ writingDirection: 'ltr', textAlign: 'left' }}
        >
          {prompt ? (
            <Txt v={big ? 'codeLg' : 'code'} color={A.accent}>
              {'$ '}
            </Txt>
          ) : null}
          {value}
        </Txt>
        {action}
      </View>
    </View>
  );
}

/** One red laser rule with a centre node (section divider). */
export function Laser() {
  const A = useAccent();
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={{ height: 9, justifyContent: 'center' }}
    >
      <View style={{ height: 1, backgroundColor: A.deep }} />
      <View
        style={{
          position: 'absolute',
          alignSelf: 'center',
          width: 7,
          height: 7,
          backgroundColor: A.accent,
        }}
      />
    </View>
  );
}

export function Chip({
  label,
  tone = 'neutral',
  icon,
}: {
  label: string;
  tone?: 'neutral' | 'active' | 'ok' | 'warn';
  icon?: IconName;
}) {
  const A = useAccent();
  const color =
    tone === 'warn' ? C.red : tone === 'active' ? A.accent : tone === 'ok' ? C.fg : C.muted;
  return (
    <View style={[styles.chip, { borderColor: tone === 'neutral' ? C.line2 : color }]}>
      {icon ? (
        <Icon name={icon} size={14} color={color} />
      ) : (
        <View style={{ width: 6, height: 6, backgroundColor: color }} />
      )}
      <Label color={color} style={{ flexShrink: 1 }}>
        {label}
      </Label>
    </View>
  );
}

/** Section heading: mono label, optional icon and a trailing count / note. */
export function SectionHead({
  label,
  icon,
  trailing,
  color,
}: {
  label: string;
  icon?: IconName;
  trailing?: string;
  color?: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={trailing ? `${label}, ${trailing}` : label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: S.sm }}
    >
      {icon ? <Icon name={icon} size={16} color={color ?? C.dim} /> : null}
      <Label color={color} style={{ flexShrink: 1 }}>
        {label}
      </Label>
      {trailing ? (
        <Txt v="small" tabular numberOfLines={1} style={{ marginStart: 'auto' }}>
          {trailing}
        </Txt>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ controls */

type ButtonKind = 'eye' | 'plain' | 'link' | 'danger';

export function Button({
  label,
  onPress,
  kind = 'plain',
  disabled,
  busy,
  hint,
  icon,
  small,
  a11yLabel,
}: {
  label: string;
  onPress: () => void;
  kind?: ButtonKind;
  disabled?: boolean;
  busy?: boolean;
  hint?: string;
  icon?: IconName;
  small?: boolean;
  /** Spoken label when the visible one is ambiguous (three "Copy" buttons on one screen). */
  a11yLabel?: string;
}) {
  const ring = useFocusRing();
  const off = disabled || busy;
  const eye = kind === 'eye';
  const A = useAccent();
  const fg = eye ? A.on : kind === 'danger' ? C.red : kind === 'link' ? A.accent : C.fg;
  return (
    <Pressable
      accessibilityRole={kind === 'link' ? 'link' : 'button'}
      accessibilityLabel={a11yLabel ?? label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      disabled={off}
      onPress={onPress}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      style={({ pressed }: PressableStateCallbackType) => [
        styles.btn,
        small && { minHeight: TOUCH, paddingHorizontal: S.md, alignSelf: 'flex-start' },
        eye && { backgroundColor: A.accent, borderColor: A.accent },
        kind === 'danger' && { borderColor: C.red },
        kind === 'link' && {
          borderColor: 'transparent',
          backgroundColor: 'transparent',
          justifyContent: 'flex-start',
          paddingHorizontal: 0,
        },
        off && { opacity: 0.45 },
        pressed && !eye && { borderColor: C.fg },
        pressed && eye && { backgroundColor: A.pressed },
      ]}
    >
      {({ pressed }) => (
        <>
          {(ring.focused || pressed) && <Brackets color={A.accent} width={2} size={14} inset={5} />}
          {busy ? (
            <ActivityIndicator color={fg} />
          ) : icon ? (
            <Icon name={icon} size={18} color={fg} />
          ) : null}
          <ButtonLabel color={fg} link={kind === 'link'}>
            {label}
          </ButtonLabel>
        </>
      )}
    </Pressable>
  );
}

function ButtonLabel({
  children,
  color,
  link,
}: {
  children: string;
  color: string;
  link: boolean;
}) {
  const { fonts, dir } = useI18n();
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={MIN_FONT_SCALE}
      android_hyphenationFrequency="none"
      style={[
        textStyle('label', fonts),
        {
          color,
          fontSize: 14,
          letterSpacing: fonts.script ? 0 : 0.6,
          flexShrink: 1,
          writingDirection: dir,
        },
        link && { textTransform: 'none', textDecorationLine: 'underline', fontSize: 15 },
      ]}
    >
      {children}
    </Text>
  );
}

/** Square icon-only button (48 dp), e.g. Back in the header. */
export function IconButton({
  icon,
  label,
  onPress,
  color = C.fg,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  color?: string;
}) {
  const ring = useFocusRing();
  const A = useAccent();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      hitSlop={4}
      style={({ pressed }) => [
        {
          width: TOUCH,
          height: TOUCH,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: pressed ? C.fg : C.line2,
        },
      ]}
    >
      {ring.focused ? <Brackets color={A.accent} width={2} size={10} inset={4} /> : null}
      <Icon name={icon} size={22} color={color} />
    </Pressable>
  );
}

/**
 * Segmented control (role radiogroup + radio): segments sized to their label, one line each;
 * when the row is too narrow, whole segments wrap to the next line.
 */
export function Segmented<K extends string>({
  label,
  value,
  options,
  onChange,
  plain,
}: {
  label: string;
  value: K;
  options: readonly { key: K; label: string; icon?: IconName; disabled?: boolean; hint?: string }[];
  onChange: (k: K) => void;
  /** Names as written (language names), not the upper-case mono label style. */
  plain?: boolean;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: S.sm }}
    >
      {options.map((o) => (
        <Segment
          key={o.key}
          plain={plain}
          label={o.label}
          icon={o.icon}
          disabled={o.disabled}
          hint={o.hint}
          selected={o.key === value}
          onPress={() => onChange(o.key)}
        />
      ))}
    </View>
  );
}

function Segment({
  label,
  icon,
  selected,
  onPress,
  plain,
  disabled,
  hint,
}: {
  label: string;
  icon?: IconName;
  selected: boolean;
  onPress: () => void;
  plain?: boolean;
  disabled?: boolean;
  hint?: string;
}) {
  const ring = useFocusRing();
  const A = useAccent();
  const fg = selected ? A.on : C.fg;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      disabled={disabled}
      onPress={onPress}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      style={({ pressed }) => [
        styles.segment,
        selected && { backgroundColor: A.accent, borderColor: A.accent },
        pressed && !selected && { borderColor: C.fg },
        disabled && { opacity: 0.45 },
      ]}
    >
      {ring.focused ? <Brackets color={A.accent} width={2} size={10} inset={4} /> : null}
      {icon ? <Icon name={icon} size={16} color={fg} /> : null}
      <Label v={plain ? 'body' : 'label'} color={fg}>
        {label}
      </Label>
    </Pressable>
  );
}

/** A collapsible section: header button (expanded state for TalkBack) + content when open. */
export function Expander({
  title,
  icon,
  children,
  initiallyOpen = false,
}: {
  title: string;
  icon?: IconName;
  children: ReactNode;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const ring = useFocusRing();
  const A = useAccent();
  return (
    <View style={{ borderWidth: 1, borderColor: C.line, backgroundColor: C.panel }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        onPress={() => setOpen((o) => !o)}
        onFocus={ring.onFocus}
        onBlur={ring.onBlur}
        style={({ pressed }) => [styles.expHead, pressed && { backgroundColor: C.panel2 }]}
      >
        {ring.focused ? <Brackets color={A.accent} width={2} size={12} inset={-2} /> : null}
        {icon ? <Icon name={icon} size={18} color={C.muted} /> : null}
        <Txt color={C.fg} numberOfLines={2} style={{ flex: 1 }}>
          {title}
        </Txt>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={20} color={C.muted} />
      </Pressable>
      {open ? (
        <View style={{ paddingHorizontal: S.md, paddingBottom: S.md, gap: S.md }}>{children}</View>
      ) : null}
    </View>
  );
}

/** Checkbox row (role checkbox, the whole row toggles). */
export function Check({
  checked,
  onChange,
  label,
  hint,
  small,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: string;
  /** 14 sp label (the checkout consent line stays two or three lines). */
  small?: boolean;
}) {
  const ring = useFocusRing();
  const A = useAccent();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={() => onChange(!checked)}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      style={styles.row}
    >
      {ring.focused && <Brackets color={A.accent} width={2} size={14} inset={4} />}
      <View style={[styles.box, checked && { backgroundColor: A.accent, borderColor: A.accent }]}>
        {checked ? <View style={{ width: 10, height: 10, backgroundColor: A.on }} /> : null}
      </View>
      <Txt wrap v={small ? 'small' : 'body'} style={{ flex: 1 }} color={C.fg}>
        {label}
      </Txt>
    </Pressable>
  );
}

/** One option of a radio group (wrap the group in <View accessibilityRole="radiogroup">). */
export function Radio({
  selected,
  onPress,
  label,
  detail,
  disabled,
}: {
  selected: boolean;
  onPress: () => void;
  label: string;
  detail?: string;
  disabled?: boolean;
}) {
  const ring = useFocusRing();
  const A = useAccent();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      disabled={disabled}
      onPress={onPress}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      style={[
        styles.row,
        styles.option,
        selected && { borderColor: A.accent },
        disabled && { opacity: 0.5 },
      ]}
    >
      {(ring.focused || selected) && (
        <Brackets
          color={A.accent}
          width={selected ? 1 : 2}
          size={12}
          inset={ring.focused ? 4 : 0}
        />
      )}
      <View style={[styles.dot, selected && { borderColor: A.accent }]}>
        {selected ? <View style={{ width: 8, height: 8, backgroundColor: A.accent }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt color={C.fg} numberOfLines={2}>
          {label}
        </Txt>
        {detail ? (
          <Txt v="small" wrap>
            {detail}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A list row that opens something. */
export function RowLink({
  title,
  subtitle,
  trailing,
  onPress,
  label,
  icon,
  dense,
}: {
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  onPress: () => void;
  label?: string;
  icon?: IconName;
  /** One line (48 dp): name + trailing value, e.g. "Spain … from €5.90". */
  dense?: boolean;
}) {
  const ring = useFocusRing();
  const A = useAccent();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onFocus={ring.onFocus}
      onBlur={ring.onBlur}
      style={({ pressed }) => [
        styles.listRow,
        dense && { minHeight: TOUCH, paddingVertical: S.sm },
        pressed && { backgroundColor: C.panel2 },
      ]}
    >
      {ring.focused && <Brackets color={A.accent} width={2} size={14} inset={-2} />}
      {icon ? <Icon name={icon} size={18} color={C.dim} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt color={C.fg} numberOfLines={dense ? 1 : 2}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt v="small" numberOfLines={2}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {trailing}
      <Icon name="chevronRight" size={18} color={C.dim} />
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  error,
  ok,
  ...input
}: TextInputProps & {
  label: string;
  hint?: string;
  error?: string | null;
  ok?: string | null;
}) {
  const { fonts, dir } = useI18n();
  const [focused, setFocused] = useState(false);
  const A = useAccent();
  const id = useRef(`f${Math.random().toString(36).slice(2)}`).current;
  return (
    <View style={{ gap: S.xs }}>
      <Txt v="label" nativeID={`${id}-l`}>
        {label}
      </Txt>
      <View>
        {focused && <Brackets color={A.accent} width={2} size={14} inset={4} />}
        <TextInput
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-l`}
          accessibilityHint={error ?? hint}
          placeholderTextColor={C.dim}
          selectionColor={A.accent}
          cursorColor={A.accent}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          importantForAutofill="no"
          autoComplete="off"
          {...input}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={[
            {
              minHeight: TOUCH + 4,
              borderWidth: 1,
              borderColor: error ? C.red : focused ? C.muted : C.line2,
              backgroundColor: C.term,
              color: C.fg,
              fontFamily: fonts.code,
              fontSize: 17,
              paddingHorizontal: S.md,
              paddingVertical: S.sm,
              textAlign: dir === 'rtl' && !input.multiline ? 'right' : 'left',
            },
            input.multiline && { minHeight: 120, textAlignVertical: 'top' },
            input.style,
          ]}
        />
      </View>
      {error ? (
        <Txt v="small" color={C.red} accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : ok ? (
        <Txt v="small" color={C.fg} accessibilityLiveRegion="polite">
          {ok}
        </Txt>
      ) : hint ? (
        <Txt v="small">{hint}</Txt>
      ) : null}
    </View>
  );
}

/** Search box: magnifier, the label as placeholder + accessible name, a Clear button. */
export function SearchField({
  label,
  value,
  onChangeText,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
}) {
  const { t, fonts, dir } = useI18n();
  const [focused, setFocused] = useState(false);
  const A = useAccent();
  return (
    <View style={[styles.search, { borderColor: focused ? C.muted : C.line2 }]}>
      {focused && <Brackets color={A.accent} width={2} size={14} inset={4} />}
      <Icon name="search" size={20} color={C.dim} />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={C.dim}
        selectionColor={A.accent}
        cursorColor={A.accent}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        importantForAutofill="no"
        autoComplete="off"
        returnKeyType="search"
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          flex: 1,
          minHeight: TOUCH,
          color: C.fg,
          fontFamily: fonts.sans,
          fontSize: 16,
          paddingVertical: 0,
          textAlign: dir === 'rtl' ? 'right' : 'left',
        }}
      />
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.clear')}
          onPress={() => onChangeText('')}
          hitSlop={4}
          style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="x" size={18} color={C.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Notice({
  text,
  tone = 'neutral',
  small,
}: {
  text: string;
  tone?: 'neutral' | 'warn' | 'ok';
  small?: boolean;
}) {
  const { t } = useI18n();
  const [settingsFailed, setSettingsFailed] = useState(false);
  const icon: IconName = tone === 'warn' ? 'alert' : tone === 'ok' ? 'check' : 'info';
  // "Can't reach GhostBee" (errors.network) anywhere in the app: GrapheneOS can revoke the Network
  // permission per app, so offer this app's App info screen next to the message.
  const network = text === t('errors.network');
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        styles.notice,
        small && { paddingVertical: S.sm },
        tone === 'warn' && { borderStartColor: C.red },
        tone === 'ok' && { borderStartColor: C.fg },
        network && { flexWrap: 'wrap' },
      ]}
    >
      <Icon name={icon} size={18} color={tone === 'warn' ? C.red : C.muted} />
      <Txt
        v={small ? 'small' : 'body'}
        color={tone === 'warn' ? C.fg : C.muted}
        style={{ flex: 1 }}
      >
        {text}
      </Txt>
      {network ? (
        <View style={{ width: '100%', gap: S.xs }}>
          <Button
            small
            icon="settings"
            label={t('errors.openAppSettings')}
            onPress={async () => setSettingsFailed(!(await openAppSettings()))}
          />
          {settingsFailed ? <Txt v="small">{t('errors.appSettingsFailed')}</Txt> : null}
        </View>
      ) : null}
    </View>
  );
}

export function Progress({ fraction, label }: { fraction: number; label: string }) {
  const A = useAccent();
  const pct = Math.max(0, Math.min(1, fraction));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}
      style={{ gap: S.sm }}
    >
      <View style={{ height: 6, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line2 }}>
        <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: A.accent }} />
      </View>
      <Txt v="small" tabular>
        {label}
      </Txt>
    </View>
  );
}

/** Proof-of-work progress with a Cancel button. */
export function PowProgress({ pow }: { pow: { progress: number | null; cancel: () => void } }) {
  const { t } = useI18n();
  if (pow.progress === null) return null;
  return (
    <View style={{ gap: S.sm }}>
      <Txt v="small">{t('pow.lede')}</Txt>
      <Progress
        fraction={pow.progress}
        label={keepUnits(t('pow.progress', { pct: Math.round(pow.progress * 100) }))}
      />
      <Button small label={t('common.cancel')} onPress={pow.cancel} />
    </View>
  );
}

export function Loading() {
  const { t } = useI18n();
  const A = useAccent();
  return (
    <View
      style={{ padding: S.xl, alignItems: 'center', gap: S.md }}
      accessibilityLiveRegion="polite"
    >
      <ActivityIndicator color={A.accent} size="large" />
      <Txt v="small">{t('common.loading')}</Txt>
    </View>
  );
}

/* ------------------------------------------------------------------ screen */

/**
 * Screen frame: safe areas, a header with Back (when there is somewhere to go back to), a focused
 * title for TalkBack on every screen change, and a scroll body.
 */
export function Screen({
  title,
  children,
  footer,
  noBack,
  scroll = true,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  noBack?: boolean;
  scroll?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const nav = useNav();
  const { t, dir, fonts } = useI18n();
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    const id = setTimeout(() => {
      if (titleRef.current)
        AccessibilityInfo.sendAccessibilityEvent(titleRef.current as never, 'focus');
    }, 250);
    return () => clearTimeout(id);
  }, []);
  const canBack = !noBack && nav.depth > 1;
  // Without a footer the last content must clear the system navigation bar.
  const bottom = footer ? S.xl : S.xl + insets.bottom;
  const body = <View style={{ padding: S.lg, gap: S.lg, paddingBottom: bottom }}>{children}</View>;
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: insets.top }}>
      <View style={styles.header}>
        {canBack ? (
          <IconButton icon="chevronLeft" label={t('common.back')} onPress={() => nav.back()} />
        ) : null}
        <Text
          ref={titleRef}
          accessibilityRole="header"
          numberOfLines={2}
          android_hyphenationFrequency="none"
          style={[
            textStyle('title', fonts),
            { writingDirection: dir, flex: 1, fontSize: 24, lineHeight: fonts.script ? 34 : 28 },
          ]}
        >
          {title}
        </Text>
      </View>
      {scroll ? (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
          {body}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{body}</View>
      )}
      {footer ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, S.md) }]}>
          {footer}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  term: {
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.term,
  },
  termBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: S.md,
    paddingVertical: S.sm,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
    backgroundColor: C.panel,
  },
  termDot: { width: 8, height: 8, borderWidth: 1, borderColor: C.line2 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    borderWidth: 1,
    paddingHorizontal: S.sm,
    paddingVertical: 2,
    backgroundColor: C.bg,
  },
  btn: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: S.sm,
    paddingHorizontal: S.lg,
    paddingVertical: S.sm,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: 'rgba(7,8,10,0.55)',
  },
  row: {
    minHeight: TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    paddingVertical: S.sm,
  },
  option: {
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    paddingHorizontal: S.md,
  },
  box: {
    width: 22,
    height: 22,
    borderWidth: 2,
    borderColor: C.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 20,
    height: 20,
    borderWidth: 2,
    borderColor: C.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.md,
    paddingVertical: S.md,
    paddingHorizontal: S.sm,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: S.sm,
    borderStartWidth: 3,
    borderStartColor: C.line2,
    backgroundColor: C.panel,
    paddingVertical: S.md,
    paddingHorizontal: S.md,
  },
  header: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: S.lg,
    paddingVertical: S.sm,
    gap: S.md,
    borderBottomWidth: 1,
    borderBottomColor: C.line,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    paddingStart: S.md,
    borderWidth: 1,
    backgroundColor: C.term,
  },
  segment: {
    minHeight: TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.xs,
    paddingHorizontal: S.md,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.panel,
  },
  expHead: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    paddingHorizontal: S.md,
    paddingVertical: S.sm,
  },
  footer: {
    paddingHorizontal: S.lg,
    paddingTop: S.md,
    gap: S.sm,
    borderTopWidth: 1,
    borderTopColor: C.line,
    backgroundColor: C.bg,
  },
});
