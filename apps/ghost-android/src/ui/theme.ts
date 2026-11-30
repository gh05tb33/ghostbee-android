/**
 * Tokens of the ghostbee.io look (apps/ghost/src/styles/ghost.css): near-black, off-white, one
 * red "eye" accent. Text colours are ≥ 4.5:1 on every surface (test/theme.test.ts):
 * fg #E8E6E1, muted #A9ADB3, dim #8B9198, red #FF4438 on #07080A / #0D0F12 / #14171B / #050607.
 */
import type { TextStyle } from 'react-native';
import { type GhostAppLocale, SYSTEM_FONT_LOCALES } from '../lib/i18n-core';

export const C = {
  bg: '#07080A',
  panel: '#0D0F12',
  panel2: '#14171B',
  term: '#050607',
  line: '#262A30',
  line2: '#3A3F47',
  fg: '#E8E6E1',
  muted: '#A9ADB3',
  dim: '#8B9198',
  red: '#FF4438',
  redDeep: '#B3150F',
  onRed: '#07080A',
} as const;

/**
 * The accent: red "eye" by default, phosphor green while the primary eSIM is online
 * (`GET /ghost/status` state `active`, lib/status.ts). Errors and warnings never use the accent:
 * they stay `C.red` (semantic), whatever the accent is.
 */
export interface Accent {
  name: 'red' | 'green';
  /** Text, focus brackets, selected states, progress, indicators. */
  accent: string;
  /** Laser rules and other non-text lines. */
  deep: string;
  /** Text on an accent-filled button. */
  on: string;
  /** Pressed accent button. */
  pressed: string;
}

export const ACCENTS: Readonly<Record<Accent['name'], Accent>> = {
  red: { name: 'red', accent: '#FF4438', deep: '#B3150F', on: '#07080A', pressed: '#FF5A4F' },
  green: { name: 'green', accent: '#3BE38A', deep: '#1F9D5C', on: '#07080A', pressed: '#5CEBA0' },
};

export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Minimum touch target (dp). */
export const TOUCH = 48;
export const CORNER = 12;

/** Font families (Android: file names of the bundled OFL fonts, app.config.ts FONTS). */
export interface Fonts {
  display: string | undefined;
  displayBold: string | undefined;
  sans: string | undefined;
  sansBold: string | undefined;
  /** HUD labels (mono, upper case in Latin / Cyrillic). */
  label: string | undefined;
  /** Codes, addresses, amounts: always JetBrains Mono (Latin data in every locale). */
  code: string;
  codeBold: string;
  /** Script locales (zh, hi, bn, ar): system font, no letter-spacing, no upper case. */
  script: boolean;
}

export function fontsFor(locale: GhostAppLocale): Fonts {
  const script = SYSTEM_FONT_LOCALES.has(locale);
  return {
    display: script ? undefined : 'Tektur-Medium',
    displayBold: script ? undefined : 'Tektur-Bold',
    sans: script ? undefined : 'Inter-Regular',
    sansBold: script ? undefined : 'Inter-SemiBold',
    label: script ? undefined : 'JetBrainsMono-Bold',
    code: 'JetBrainsMono-Regular',
    codeBold: 'JetBrainsMono-Bold',
    script,
  };
}

export type Variant = 'hero' | 'title' | 'h2' | 'body' | 'small' | 'label' | 'code' | 'codeLg';

export function textStyle(v: Variant, f: Fonts): TextStyle {
  const bold = (family: string | undefined): TextStyle =>
    family ? { fontFamily: family } : { fontWeight: '700' };
  switch (v) {
    case 'hero':
      return { ...bold(f.displayBold), fontSize: 34, lineHeight: f.script ? 46 : 38, color: C.fg };
    case 'title':
      return { ...bold(f.displayBold), fontSize: 26, lineHeight: f.script ? 36 : 30, color: C.fg };
    case 'h2':
      return { ...bold(f.display), fontSize: 19, lineHeight: f.script ? 28 : 24, color: C.fg };
    case 'body':
      return { fontFamily: f.sans, fontSize: 16, lineHeight: f.script ? 27 : 24, color: C.muted };
    case 'small':
      return { fontFamily: f.sans, fontSize: 14, lineHeight: f.script ? 23 : 20, color: C.dim };
    case 'label':
      return {
        ...bold(f.label),
        fontSize: 12,
        lineHeight: 18,
        letterSpacing: f.script ? 0 : 1.4,
        textTransform: f.script ? 'none' : 'uppercase',
        color: C.dim,
      };
    case 'code':
      return { fontFamily: f.code, fontSize: 15, lineHeight: 22, color: C.fg };
    case 'codeLg':
      return { fontFamily: f.code, fontSize: 18, lineHeight: 26, color: C.fg };
  }
}

/** Relative luminance contrast (WCAG 2.x), for the token test. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
