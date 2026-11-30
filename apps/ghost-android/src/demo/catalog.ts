/**
 * DEMO mode only (see src/demo/fake-api.ts): a snapshot of the roambee.io price list for the
 * fake `/ghost/plans`. EUR + USD minor units from @ghostbee/catalog on 2026-11-29 (plan shapes
 * 1 GB/7 d, 3/15, 5/30, 10/30, 20/30; every price ends in .90). Static data, so the app does not
 * depend on the catalog package; never bundled in a release build.
 */
import {
  GHOST_CREDIT_MAX_BALANCE_CENTS,
  GHOST_CREDIT_MAX_TOPUP_CENTS,
  GHOST_CREDIT_MIN_TOPUP_CENTS,
  GHOST_CREDIT_TOPUP_PRESETS,
  type GhostDestination,
  type GhostFeatured,
  type GhostNonstop,
  type GhostPlansResponse,
} from '@ghostbee/shared/ghost';

type CryptoAsset = GhostPlansResponse['assets'][number];

type Row = [gb: number, days: number, eur: number, usd: number];

const RAW: ReadonlyArray<[id: string, name: string, plans: Row[]]> = [
  [
    'c:es',
    'Spain',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:it',
    'Italy',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:fr',
    'France',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:de',
    'Germany',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:gb',
    'United Kingdom',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:pt',
    'Portugal',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:gr',
    'Greece',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:hr',
    'Croatia',
    [
      [1, 7, 590, 690],
      [3, 15, 1090, 1190],
      [5, 30, 1390, 1590],
      [10, 30, 2290, 2490],
      [20, 30, 3790, 4190],
    ],
  ],
  [
    'c:rs',
    'Serbia',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:tr',
    'Türkiye',
    [
      [1, 7, 590, 690],
      [3, 15, 1090, 1190],
      [5, 30, 1390, 1590],
      [10, 30, 2290, 2490],
      [20, 30, 3790, 4190],
    ],
  ],
  [
    'c:us',
    'United States',
    [
      [1, 7, 690, 790],
      [3, 15, 1390, 1590],
      [5, 30, 1790, 1990],
      [10, 30, 2890, 3190],
      [20, 30, 4890, 5290],
    ],
  ],
  [
    'c:jp',
    'Japan',
    [
      [1, 7, 590, 690],
      [3, 15, 1090, 1190],
      [5, 30, 1390, 1590],
      [10, 30, 2290, 2490],
      [20, 30, 3790, 4190],
    ],
  ],
  [
    'c:th',
    'Thailand',
    [
      [1, 7, 490, 590],
      [3, 15, 890, 990],
      [5, 30, 1190, 1290],
      [10, 30, 1790, 1990],
      [20, 30, 2990, 3290],
    ],
  ],
  [
    'c:ae',
    'United Arab Emirates',
    [
      [1, 7, 790, 890],
      [3, 15, 1490, 1690],
      [5, 30, 1990, 2190],
      [10, 30, 3190, 3490],
      [20, 30, 5290, 5790],
    ],
  ],
  [
    'c:mx',
    'Mexico',
    [
      [1, 7, 690, 790],
      [3, 15, 1290, 1490],
      [5, 30, 1690, 1890],
      [10, 30, 2690, 2990],
      [20, 30, 4490, 4890],
    ],
  ],
  [
    'c:id',
    'Indonesia',
    [
      [1, 7, 490, 590],
      [3, 15, 990, 1090],
      [5, 30, 1290, 1490],
      [10, 30, 2090, 2290],
      [20, 30, 3390, 3690],
    ],
  ],
  [
    'c:vn',
    'Vietnam',
    [
      [1, 7, 490, 590],
      [3, 15, 890, 990],
      [5, 30, 1190, 1290],
      [10, 30, 1790, 1990],
      [20, 30, 2990, 3290],
    ],
  ],
  [
    'c:au',
    'Australia',
    [
      [1, 7, 790, 890],
      [3, 15, 1490, 1690],
      [5, 30, 1990, 2190],
      [10, 30, 3190, 3490],
      [20, 30, 5290, 5790],
    ],
  ],
  [
    'r:eu',
    'Europe',
    [
      [1, 7, 590, 690],
      [3, 15, 1190, 1290],
      [5, 30, 1590, 1790],
      [10, 30, 2490, 2690],
      [20, 30, 4090, 4490],
    ],
  ],
  [
    'r:bk',
    'Balkans',
    [
      [1, 7, 590, 690],
      [3, 15, 1090, 1190],
      [5, 30, 1690, 1890],
      [10, 30, 3190, 3490],
      [20, 30, 5890, 6390],
    ],
  ],
  [
    'r:sea',
    'Southeast Asia',
    [
      [1, 7, 590, 690],
      [3, 15, 1090, 1190],
      [5, 30, 1390, 1590],
      [10, 30, 2290, 2490],
      [20, 30, 3790, 4190],
    ],
  ],
  [
    'r:as',
    'Asia',
    [
      [1, 7, 690, 790],
      [3, 15, 1390, 1590],
      [5, 30, 1790, 1990],
      [10, 30, 2890, 3190],
      [20, 30, 4890, 5290],
    ],
  ],
  [
    'r:am',
    'North America',
    [
      [1, 7, 790, 890],
      [3, 15, 1590, 1790],
      [5, 30, 2090, 2290],
      [10, 30, 3390, 3690],
      [20, 30, 5590, 6090],
    ],
  ],
  [
    'r:glb',
    'Global',
    [
      [1, 7, 990, 1090],
      [3, 30, 1890, 2090],
      [5, 30, 2990, 3290],
      [10, 30, 5590, 6090],
      [20, 30, 9790, 10590],
    ],
  ],
];

/** A stable, valid v4-shaped UUID from two small numbers (demo ids only). */
export const demoUuid = (a: number, b: number): string =>
  `${a.toString(16).padStart(8, '0')}-0000-4000-8000-${b.toString(16).padStart(12, '0')}`;

/**
 * Nonstop (ADR 0133) in the demo: the roambee.io Nonstop list prices of 2026-11-29
 * (@ghostbee/catalog nonstop-prices, EUR + USD minor units per length), 2 GB a day at full speed
 * then 1 Mbps; Serbia 3 GB a day (owner 2026-11-22: RS/ME/AL 3 GB).
 */
type NsRow = [days: number, eur: number, usd: number];
const NS_EU: NsRow[] = [
  [1, 290, 290],
  [3, 690, 790],
  [5, 1090, 1190],
  [7, 1490, 1690],
  [10, 2090, 2290],
  [15, 2990, 3290],
  [30, 5290, 5790],
];
const NS_ES: NsRow[] = [
  [1, 290, 290],
  [3, 690, 790],
  [5, 1090, 1190],
  [7, 1390, 1490],
  [10, 1890, 2090],
  [15, 2690, 2990],
  [30, 4990, 5490],
];
const NS_US: NsRow[] = [
  [1, 290, 290],
  [3, 690, 790],
  [5, 1090, 1190],
  [7, 1490, 1690],
  [10, 2090, 2290],
  [15, 3090, 3390],
  [30, 5890, 6490],
];
const NS_JP: NsRow[] = [
  [1, 290, 290],
  [3, 790, 890],
  [5, 1290, 1390],
  [7, 1690, 1890],
  [10, 2390, 2590],
  [15, 3490, 3890],
  [30, 6290, 6890],
];
const NS_TR: NsRow[] = [
  [1, 190, 190],
  [3, 490, 590],
  [5, 790, 890],
  [7, 1090, 1190],
  [10, 1490, 1690],
  [15, 2090, 2290],
  [30, 3990, 4390],
];
const NONSTOP: Readonly<Record<string, { dailyMb: number; rows: NsRow[] }>> = {
  'r:eu': { dailyMb: 2048, rows: NS_EU },
  'c:es': { dailyMb: 2048, rows: NS_ES },
  'c:rs': { dailyMb: 3072, rows: NS_ES },
  'c:us': { dailyMb: 2048, rows: NS_US },
  'c:jp': { dailyMb: 2048, rows: NS_JP },
  'c:tr': { dailyMb: 2048, rows: NS_TR },
};
export const DEMO_THROTTLE_KBPS = 1000;

const nonstopOf = (id: string, i: number): GhostNonstop | null => {
  const n = NONSTOP[id];
  if (!n) return null;
  const gb = Math.round((n.dailyMb / 1024) * 10) / 10;
  return {
    kind: 'daily',
    dailyMb: n.dailyMb,
    throttleKbps: DEMO_THROTTLE_KBPS,
    minDays: n.rows[0]![0],
    maxDays: n.rows[n.rows.length - 1]![0],
    fairUse: `${gb} GB a day at full speed, then up to 1 Mbps for the rest of the day. Personal use only: no reselling, servers or permanent hotspot use.`,
    plans: n.rows.map(([days, eur, usd], j) => ({
      id: demoUuid(0xe0000 + i, j + 1),
      kind: 'daily' as const,
      days,
      dailyMb: n.dailyMb,
      throttleKbps: DEMO_THROTTLE_KBPS,
      dataMb: n.dailyMb * days,
      prices: { EUR: eur, USD: usd },
      perDayPrices: { EUR: Math.round(eur / days), USD: Math.round(usd / days) },
    })),
  };
};

export const DEMO_DESTINATIONS: readonly GhostDestination[] = RAW.map(([id, name, plans], i) => ({
  id,
  name,
  kind: id.startsWith('r:') ? ('region' as const) : ('country' as const),
  plans: plans.map(([gb, days, eur, usd], j) => ({
    id: demoUuid(0xd0000 + i, j + 1),
    kind: 'data' as const,
    dataMb: gb * 1024,
    days,
    prices: { EUR: eur, USD: usd },
  })),
  nonstop: nonstopOf(id, i),
}));

/** The API's display order: Global, regions, Nonstop, countries (clients sort countries). */
export const DEMO_FEATURED: GhostFeatured = {
  groups: [
    { key: 'global', destinationIds: ['r:glb'] },
    { key: 'regions', destinationIds: ['r:eu', 'r:bk', 'r:as', 'r:sea', 'r:am'] },
    { key: 'nonstop', destinationIds: ['r:eu', 'c:es', 'c:rs', 'c:us', 'c:jp', 'c:tr'] },
    {
      key: 'countries',
      destinationIds: DEMO_DESTINATIONS.filter((d) => d.kind === 'country')
        .map((d) => d.id)
        .sort(),
    },
  ],
};

/** Coin price in EUR per coin (made-up demo quotes) and decimals shown in the amount. */
export const DEMO_RATES: Readonly<Record<string, { eur: number; precision: number }>> = {
  'btc-bitcoin': { eur: 81_250, precision: 8 },
  'usdt-tron': { eur: 0.93, precision: 2 },
  'trx-tron': { eur: 0.24, precision: 2 },
  'ton-ton': { eur: 4.85, precision: 3 },
  'usdt-ton': { eur: 0.93, precision: 2 },
  'usdc-ethereum': { eur: 0.93, precision: 2 },
};

/** The screenable assets Ghost offers (bitcoin, tron, ton, EVM tokens), as in crypto_assets. */
export const DEMO_ASSETS: readonly CryptoAsset[] = [
  {
    id: 'btc-bitcoin',
    symbol: 'BTC',
    network: 'bitcoin',
    networkName: 'Bitcoin',
    decimals: 8,
    contract: null,
    icon: 'btc',
    networkIcon: 'bitcoin',
    confirmationsRequired: 2,
    enabled: true,
    minOrderEurCents: 0,
  },
  {
    id: 'usdt-tron',
    symbol: 'USDT',
    network: 'tron',
    networkName: 'TRON (TRC-20)',
    decimals: 6,
    contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    icon: 'usdt',
    networkIcon: 'tron',
    confirmationsRequired: 19,
    enabled: true,
    minOrderEurCents: 0,
  },
  {
    id: 'trx-tron',
    symbol: 'TRX',
    network: 'tron',
    networkName: 'TRON',
    decimals: 6,
    contract: null,
    icon: 'trx',
    networkIcon: 'tron',
    confirmationsRequired: 19,
    enabled: true,
    minOrderEurCents: 0,
  },
  {
    id: 'ton-ton',
    symbol: 'TON',
    network: 'ton',
    networkName: 'TON',
    decimals: 9,
    contract: null,
    icon: 'ton',
    networkIcon: 'ton',
    confirmationsRequired: 1,
    enabled: true,
    minOrderEurCents: 0,
  },
  {
    id: 'usdt-ton',
    symbol: 'USDT',
    network: 'ton',
    networkName: 'TON',
    decimals: 6,
    contract: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs',
    icon: 'usdt',
    networkIcon: 'ton',
    confirmationsRequired: 1,
    enabled: true,
    minOrderEurCents: 0,
  },
  {
    // Shows the "below minimum" state on small plans (Ethereum L1 fees).
    id: 'usdc-ethereum',
    symbol: 'USDC',
    network: 'ethereum',
    networkName: 'Ethereum (ERC-20)',
    decimals: 6,
    contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    icon: 'usdc',
    networkIcon: 'ethereum',
    confirmationsRequired: 12,
    enabled: true,
    minOrderEurCents: 3000,
  },
];

export const DEMO_MARKUP_PCT = 5;
export const DEMO_QUOTE_MINUTES = 30;

export const DEMO_PLANS: GhostPlansResponse = {
  version: 'demo-2026-11-29',
  chargeCurrency: 'EUR',
  destinations: [...DEMO_DESTINATIONS],
  assets: [...DEMO_ASSETS],
  featured: DEMO_FEATURED,
  markupPct: DEMO_MARKUP_PCT,
  quoteMinutes: DEMO_QUOTE_MINUTES,
  credit: {
    minTopupCents: GHOST_CREDIT_MIN_TOPUP_CENTS,
    maxTopupCents: GHOST_CREDIT_MAX_TOPUP_CENTS,
    presetsCents: [...GHOST_CREDIT_TOPUP_PRESETS],
    topupAmountsCents: [...GHOST_CREDIT_TOPUP_PRESETS],
    maxBalanceCents: GHOST_CREDIT_MAX_BALANCE_CENTS,
  },
};
