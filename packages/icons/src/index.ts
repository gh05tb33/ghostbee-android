/**
 * @ghostbee/icons — one icon set for every surface instead of emoji pictograms (owner 2026-11-11).
 *
 * Framework-agnostic data + lookups; render with `@ghostbee/icons/web` (React DOM) or
 * `@ghostbee/icons/native` (react-native-svg).
 *
 * - Brand / OS / sign-in / social / crypto logos: Simple Icons paths (CC0-1.0, brands.gen.ts),
 *   the Google "G" from Google's sign-in branding, a drawn Windows four-pane mark (not in Simple
 *   Icons). Monochrome (`currentColor`) by default; the official colour only where it keeps ≥ 3:1
 *   against our light / dark surfaces (`brandColour`).
 * - Payment marks: the official acceptance marks already in `@ghostbee/shared/payment-marks`
 *   (Visa, Mastercard, Amex, Apple Pay, Google Pay), self-contained so they read on any surface.
 * - Device and generic glyphs: Lucide line icons (ISC), see glyphs.ts.
 * - USDC, TRX and the TRON network: web3icons mono marks (MIT, web3.gen.ts), Simple Icons lacks them.
 * - GhostBee UI icons: Tabler outline icons (MIT, tabler.gen.ts, also `@ghostbee/icons/tabler`),
 *   only the ones the GhostBee app / site use; ship `TABLER_LICENSE` in their licence notices.
 * - Country flags: real flag images (flagcdn, the set my / partners / mobile already use), with a
 *   neutral globe fallback; never regional-indicator emoji.
 */
import { PAYMENT_MARKS, type PaymentMarkId } from '@ghostbee/shared/payment-marks';
import { SIMPLE_ICONS } from './brands.gen';
import { GLYPHS, type GlyphName } from './glyphs';
import { WEB3_ICONS } from './web3.gen';

/* ------------------------------------------------------------------ model */

export interface IconLayer {
  d: string;
  /** Fixed colour (style `colour` only). */
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  transform?: string;
  /** Fill rule of the path (web3icons marks use `evenodd` for their cut-outs). */
  fillRule?: 'evenodd' | 'nonzero';
}

/**
 * - `line`: stroked glyph in `currentColor` (fill none, stroke 2, round caps).
 * - `mono`: filled brand logo in `currentColor`, or its official `hex` where that passes.
 * - `colour`: fixed multi-colour mark (Google G, payment marks); never recoloured.
 */
export type IconStyle = 'line' | 'mono' | 'colour';

export interface IconDef {
  /** Stable id (`apple`, `phone`, `visa`…). */
  id: string;
  /** English name for accessible labels / tooltips (brand names are never translated). */
  label: string;
  style: IconStyle;
  viewBox: string;
  /** Intrinsic size (aspect ratio); square icons are 24 × 24. */
  width: number;
  height: number;
  layers: readonly IconLayer[];
  /** Official brand colour (mono logos). */
  hex?: string;
}

const glyph = (id: GlyphName, label: string): IconDef => ({
  id,
  label,
  style: 'line',
  viewBox: '0 0 24 24',
  width: 24,
  height: 24,
  layers: [{ d: GLYPHS[id] }],
});

type SimpleId = keyof typeof SIMPLE_ICONS;
const simple = (id: SimpleId, label?: string): IconDef => {
  const s = SIMPLE_ICONS[id];
  return {
    id,
    label: label ?? s.title,
    style: 'mono',
    viewBox: '0 0 24 24',
    width: 24,
    height: 24,
    layers: [{ d: s.d }],
    hex: s.hex,
  };
};

const mark = (id: PaymentMarkId): IconDef => {
  const m = PAYMENT_MARKS[id];
  return {
    id,
    label: m.label,
    style: 'colour',
    viewBox: m.viewBox,
    width: m.width,
    height: m.height,
    layers: m.layers,
  };
};

/**
 * Coin / network marks Simple Icons lacks (USDC, TRX, TRON network): web3icons mono variants
 * (MIT, web3.gen.ts). Monochrome only (no official colour is vendored).
 */
type Web3Id = keyof typeof WEB3_ICONS;
const web3 = (id: Web3Id, label?: string): IconDef => {
  const w = WEB3_ICONS[id];
  return {
    id,
    label: label ?? w.title,
    style: 'mono',
    viewBox: '0 0 24 24',
    width: 24,
    height: 24,
    layers: [{ d: w.d, ...('fillRule' in w ? { fillRule: w.fillRule } : {}) }],
  };
};

/* ------------------------------------------------------------------ brands */

/** Google "G" (Google Identity branding guidelines: four colours, unaltered). */
const GOOGLE: IconDef = {
  id: 'google',
  label: 'Google',
  style: 'colour',
  viewBox: '0 0 48 48',
  width: 24,
  height: 24,
  layers: [
    {
      fill: '#EA4335',
      d: 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z',
    },
    {
      fill: '#4285F4',
      d: 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z',
    },
    {
      fill: '#FBBC05',
      d: 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z',
    },
    {
      fill: '#34A853',
      d: 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z',
    },
  ],
};

/** Windows four-pane mark (Windows 11 shape; Simple Icons does not carry Microsoft marks). */
const WINDOWS: IconDef = {
  id: 'windows',
  label: 'Windows',
  style: 'mono',
  viewBox: '0 0 24 24',
  width: 24,
  height: 24,
  layers: [{ d: 'M2 2h9.5v9.5H2zM12.5 2H22v9.5h-9.5zM2 12.5h9.5V22H2zM12.5 12.5H22V22h-9.5z' }],
  hex: '#0078D4',
};

export const BRANDS = {
  apple: simple('apple'),
  android: simple('android'),
  windows: WINDOWS,
  linux: simple('linux'),
  chrome: simple('chrome'),
  google: GOOGLE,
  facebook: simple('facebook'),
  x: simple('x'),
  telegram: simple('telegram'),
  instagram: simple('instagram'),
  threads: simple('threads'),
  tiktok: simple('tiktok'),
  youtube: simple('youtube'),
  pinterest: simple('pinterest'),
  reddit: simple('reddit'),
  meta: simple('meta'),
  googleAds: simple('googleads', 'Google Ads'),
  perplexity: simple('perplexity'),
  claude: simple('claude'),
  gemini: simple('gemini', 'Gemini'),
  duckduckgo: simple('duckduckgo', 'DuckDuckGo'),
  bitcoin: simple('bitcoin'),
  ethereum: simple('ethereum'),
  tether: simple('tether', 'Tether (USDT)'),
  solana: simple('solana'),
  bnb: simple('bnb', 'BNB'),
  polygon: simple('polygon'),
  ton: simple('ton', 'TON'),
  usdc: web3('usdc', 'USDC'),
  trx: web3('trx', 'TRX'),
  tron: web3('tron', 'TRON'),
  visa: mark('visa'),
  mastercard: mark('mastercard'),
  amex: mark('amex'),
  applePay: mark('applePay'),
  googlePay: mark('googlePay'),
} satisfies Record<string, IconDef>;
export type BrandName = keyof typeof BRANDS;

const CRYPTO: Record<string, BrandName> = {
  btc: 'bitcoin',
  eth: 'ethereum',
  usdt: 'tether',
  sol: 'solana',
  bnb: 'bnb',
  pol: 'polygon',
  matic: 'polygon',
  ton: 'ton',
  usdc: 'usdc',
  trx: 'trx',
};

/**
 * Crypto asset symbol → logo (USDC and TRX from web3icons). EURC and anything else has no
 * vendored mark: the generic coins glyph (pair it with the symbol as text).
 */
export function cryptoIcon(symbol: string | null | undefined): IconDef {
  const s = (symbol ?? '').toLowerCase();
  const b = CRYPTO[s];
  return b ? BRANDS[b] : glyph('coins', symbol ? symbol.toUpperCase() : 'Crypto');
}

const NETWORK: Record<string, BrandName> = {
  bitcoin: 'bitcoin',
  ethereum: 'ethereum',
  tron: 'tron',
  ton: 'ton',
  solana: 'solana',
  bsc: 'bnb',
  polygon: 'polygon',
};

/**
 * Payment network (`crypto_assets.network` / `networkIcon`: bitcoin, ethereum, tron, ton…) → its
 * mark, for the small badge next to a token mark. Networks without a vendored mark (arbitrum,
 * base…) give null: show the network name as text only.
 */
export function networkIcon(network: string | null | undefined): IconDef | null {
  const b = NETWORK[(network ?? '').toLowerCase()];
  return b ? BRANDS[b] : null;
}
