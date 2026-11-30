/**
 * DEMO mode (dev builds only): an in-memory fake of exactly the Ghost API the app calls, with the
 * request / response shapes of packages/shared/src/ghost.ts, so every real screen renders without a
 * backend. Enabled only by `EXPO_PUBLIC_GHOST_DEMO=1` in a `__DEV__` build (platform/api.ts); in a
 * release build the guard is the literal `false`, Metro drops the branch before it collects
 * dependencies and this folder is not in the bundle (test/demo-release.test.ts).
 *
 * - Proof-of-work: real challenges, but `maxnumber` 1000 (solved in a blink; the progress UI still
 *   shows while the challenge "loads"). Each solution is accepted once, for its action.
 * - Accounts live in memory. Signup checks handle rules and taken handles; phrase sign-in accepts
 *   any well-formed proof for a handle it does not know (and remembers it), and refuses a wrong
 *   phrase for a known one. A new signup starts empty; an account that "already existed" (phrase
 *   sign-in of an unknown handle, a token from an earlier start) has two past orders (one depleted
 *   eSIM, one expired order with a late payment, so the refund-address form shows) and one other
 *   session.
 * - A token survives a JS reload (`ghost_demo.<handle>.<random>`): the account comes back with a
 *   sign-in that is not "recent", so re-auth screens can be shown too.
 * - New orders advance by the clock: awaiting_payment → confirming after 15 s → paid after 25 s →
 *   fulfilled after 30 s (activation code `LPA:1$rsp.roambee.io$DEMO-XXXX`, fake ICCID, usage).
 *   An order paid from credit is paid at once and fulfilled after 3 s. The eSIM then goes ready →
 *   installed (20 s) → active (40 s; the app turns green) and uses a little data.
 * - Credit: every account starts at €0. A top-up (any whole-euro amount, €25 to €2,000; balance
 *   + unpaid top-ups at most €2,500) is a crypto order that is credited after 15 s.
 *   Auto-extend (Nonstop) turned on with too little credit pauses at once (`insufficient_credit`;
 *   the real API pauses only when the extension is due) and resumes when a top-up is credited.
 * - The seeded fulfilled eSIM (Japan) is depleted, so the header says "Depleted · Top up" until a
 *   new eSIM is bought.
 * - Deposit addresses start with `DEMO-`, so no wallet accepts them; no explorer links.
 * - Passkeys: the endpoints work; platform/passkeys.ts uses a fake authenticator in demo mode.
 * - Scenarios (DEMO_SCENARIOS, README "Demo scenarios"): sign up or sign in with a special handle
 *   such as `demo_underpaid` to see states and errors the happy path never reaches (underpaid /
 *   held / canceled / refunded / failed orders, passkey_limit, passkey_exists, refund_locked, a
 *   renewal order, every event kind).
 * - Errors use the contract status of their code (ERROR_STATUS) and the API's reasons.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { GhostClient } from '@ghostbee/api-client/ghost';
import {
  GHOST_AUTO_RENEW_CAP,
  GHOST_AUTO_RENEW_CAP_DAYS,
  GHOST_HANDLE_RE,
  GHOST_MAX_OPEN_ORDERS,
  GHOST_MAX_PASSKEYS,
  GHOST_RECENT_SIGNIN_MINUTES,
  GHOST_RP_ID,
  GHOST_SESSION_DAYS,
  GHOST_TOKEN_PREFIX,
  type GhostAutoExtend,
  type GhostAutoExtendPause,
  type GhostAutoRenewMode,
  type GhostAutoRenewPause,
  type GhostCreditEntry,
  type GhostCreditResponse,
  type GhostEsim,
  type GhostEsimState,
  type GhostEvent,
  type GhostOrder,
  type GhostOrderState,
  type GhostOrderSummary,
  type GhostPasskey,
  type GhostPow,
  type GhostPowChallenge,
  type GhostSessionToken,
  type GhostSignInMethod,
  type GhostStatusResponse,
  ghostCreditFifo,
  ghostTopupAmountOk,
  isReservedGhostHandle,
} from '@ghostbee/shared/ghost';
import { wantsRefundAddress } from '../lib/order-view';
import {
  DEMO_ASSETS,
  DEMO_DESTINATIONS,
  DEMO_FEATURED,
  DEMO_MARKUP_PCT,
  DEMO_PLANS,
  DEMO_QUOTE_MINUTES,
  DEMO_RATES,
  demoUuid,
} from './catalog';

type CryptoInvoice = NonNullable<GhostOrder['invoice']>;
type CryptoAssetId = CryptoInvoice['asset'];
type CryptoNetwork = CryptoInvoice['network'];

/** Milliseconds after checkout at which a demo order reaches each state. */
export const DEMO_TIMELINE = { confirming: 15_000, paid: 25_000, fulfilled: 30_000 } as const;
/** A credit top-up: seen after 8 s, credited after 15 s. */
export const DEMO_TOPUP_TIMELINE = { confirming: 8_000, credited: 15_000 } as const;
/** An order paid from credit is fulfilled this long after checkout. */
export const DEMO_CREDIT_FULFIL_MS = 3_000;
/** eSIM state after fulfilment: installed, then active (first connection). */
export const DEMO_ESIM_TIMELINE = { installed: 20_000, active: 40_000 } as const;
/** Simulated use once active (MB a second). */
const DEMO_MB_PER_S = 2;
export const DEMO_POW_MAX = 1000;
export const DEMO_SMDP = 'rsp.roambee.io';
/** Every fake deposit address starts with this (not a valid address on any chain). */
export const DEMO_ADDRESS_PREFIX = 'DEMO-';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const POW_TTL = 10 * MIN;

/**
 * Special handles (sign up or sign in with one) that show what the happy path never reaches.
 * Demo only; documented in README "Demo scenarios".
 */
export const DEMO_SCENARIOS = {
  demo_underpaid: 'a seeded underpaid order; new crypto orders end underpaid after confirming',
  demo_held: 'a seeded held order (payment under review); new crypto orders end held',
  demo_canceled: 'a seeded canceled order; new crypto orders end canceled',
  demo_refunded: 'a seeded refunded order (a refund address is 409 already_refunded)',
  demo_failed: 'a seeded failed order; new crypto orders end failed after payment',
  demo_passkeys_full: 'already has the maximum number of passkeys (adding one: passkey_limit)',
  demo_passkey_exists: 'adding a passkey answers 409 passkey_exists',
  demo_refund_locked: 'saving a refund address answers 409 refund_locked',
  demo_renewal: 'a seeded automatic renewal order (renewal: same_esim) and its renewed event',
  demo_events: 'one account event of every kind (renewed, extended, data_80, …)',
} as const;
export type DemoScenario = keyof typeof DEMO_SCENARIOS;
const isScenario = (h: string): h is DemoScenario => Object.hasOwn(DEMO_SCENARIOS, h);

/** Final order state of a scenario's orders (after confirming). */
const END_STATE: Partial<Record<DemoScenario, GhostOrderState>> = {
  demo_underpaid: 'underpaid',
  demo_held: 'held',
  demo_canceled: 'canceled',
  demo_refunded: 'refunded',
  demo_failed: 'failed',
};

/** Thrown like @ghostbee/api-client's ApiError (status, code, details, retryAfter). */
export class DemoApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly retryAfter?: number;
  constructor(status: number, code: string, details?: Record<string, unknown>) {
    super(`demo: ${code}${details?.reason ? ` (${String(details.reason)})` : ''}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const fail = (status: number, code: string, reason?: string): never => {
  throw new DemoApiError(status, code, reason ? { reason } : undefined);
};

export interface DemoOptions {
  /** The stored session token (same as the real client's getGhostToken). */
  getGhostToken?: () => string | null | undefined | Promise<string | null | undefined>;
  now?: () => number;
  /** Simulated latency per call, ms (default 350; the pow challenge waits twice as long). */
  latencyMs?: number;
  /** Randomness (tests pass a seeded one). */
  random?: () => number;
}

interface PasskeyRec extends GhostPasskey {
  credentialId: string;
}

interface Account {
  handle: string;
  /** Phrase proof; null for an account revived from a token (the first sign-in sets it). */
  proof: string | null;
  createdAt: number;
  passkeys: PasskeyRec[];
  orders: OrderRec[];
  /** "Other sessions" on other devices (only a count is ever shown). */
  otherDevices: number;
  /** Credit ledger (EUR cents; balance = sum). */
  ledger: LedgerRow[];
  refundRequest: { status: 'open' | 'done' | 'declined'; requestedOn: string } | null;
  /** DEMO_SCENARIOS handle, else null. */
  scenario: DemoScenario | null;
  /** Seeded events (scenario demo_events / demo_renewal). */
  extraEvents: GhostEvent[];
}

interface LedgerRow {
  id: number;
  kind: GhostCreditEntry['kind'];
  amountCents: number;
  at: number;
  orderNumber: string | null;
  topupId: number | null;
}

interface Session {
  token: string;
  handle: string;
  method: GhostSignInMethod;
  createdAt: number;
  expiresAt: number;
}

interface OrderRec {
  id: string;
  number: string;
  createdAt: number;
  type: 'esim' | 'credit_topup';
  payWith: 'crypto' | 'credit';
  destination: { id: string; name: string };
  plan: {
    dataMb: number;
    days: number;
    kind: 'data' | 'daily';
    dailyMb: number | null;
    throttleKbps: number | null;
  };
  totalCents: number;
  /** Null when paid from credit. */
  asset: CryptoAssetId | null;
  invoiceId: string;
  address: string;
  memo: string | null;
  amount: string;
  rate: string;
  txHash: string;
  code: string;
  iccid: string;
  /**
   * `live`: crypto, DEMO_TIMELINE · `live-credit`: paid from credit · `live-topup`: a credit
   * top-up (DEMO_TOPUP_TIMELINE) · seeds are fixed (a depleted eSIM, an expired order).
   */
  kind: 'live' | 'live-credit' | 'live-topup' | 'seed-depleted' | 'seed-expired' | 'seed-state';
  /**
   * Scenario end state: a `live` order reaches it instead of `paid` (DEMO_TIMELINE.paid); a
   * `seed-state` order is in it from the start.
   */
  endState?: GhostOrderState;
  /** Refunded by "staff" (scenario demo_refunded). */
  refundedAt?: number;
  /** Seeded eSIM: activation and usage. */
  activatedAt?: number;
  usedMb?: number;
  refundAddress: string | null;
  /** Top-up: the ledger row was written. */
  credited?: boolean;
  /** Data plan auto-renew from credit (opt-in); moves to the new eSIM when it renews. */
  renew?: RenewRec;
  /** This order is an automatic renewal of another one. */
  renewal?: { ofOrderNumber: string; delivery: 'same_esim' | 'new_esim' };
  /** Nonstop auto-extend (opt-in). */
  auto?: {
    on: boolean;
    days: number | null;
    paused: GhostAutoExtendPause | null;
    pausedAt: number | null;
  };
}

interface RenewRec {
  on: boolean;
  mode: GhostAutoRenewMode;
  paused: GhostAutoRenewPause | null;
  pausedAt: number | null;
  /** Times of automatic renewals (for the 3-in-30-days cap). */
  history: number[];
  lastRenewedAt: number | null;
  /** Turned on (again) at: the cap counts renewals after this. */
  confirmedAt: number;
}

interface PowRec {
  action: GhostPowChallenge['action'];
  salt: string;
  signature: string;
  expiresAt: number;
  used: boolean;
  handle?: string;
}

const hex = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const iso = (ms: number) => new Date(ms).toISOString();
const day = (ms: number) => iso(ms).slice(0, 10);
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Deterministic characters from a seed (addresses look real but carry the DEMO- prefix). */
function charsFrom(seed: string, alphabet: string, n: number): string {
  let out = '';
  let h = hex(seed);
  while (out.length < n) {
    for (let i = 0; i + 2 <= h.length && out.length < n; i += 2)
      out += alphabet[Number.parseInt(h.slice(i, i + 2), 16) % alphabet.length];
    h = hex(h);
  }
  return out;
}

function fakeAddress(network: CryptoNetwork, seed: string): string {
  switch (network) {
    case 'bitcoin':
      return `${DEMO_ADDRESS_PREFIX}tb1q${charsFrom(seed, BECH32, 38)}`;
    case 'tron':
      return `${DEMO_ADDRESS_PREFIX}T${charsFrom(seed, BASE58, 33)}`;
    case 'ton':
      // TON: one merchant address for every invoice; the memo identifies the payment.
      return `${DEMO_ADDRESS_PREFIX}UQ${charsFrom('ton-merchant', B64URL, 46)}`;
    default:
      return `${DEMO_ADDRESS_PREFIX}0x${charsFrom(seed, '0123456789abcdef', 40)}`;
  }
}

function paymentUri(o: OrderRec, network: CryptoNetwork): string {
  const asset = DEMO_ASSETS.find((a) => a.id === o.asset);
  const amt = o.amount.includes('.') ? o.amount.replace(/0+$/, '').replace(/\.$/, '') : o.amount;
  switch (network) {
    case 'bitcoin':
      return `bitcoin:${o.address}?amount=${amt}&label=${encodeURIComponent(o.number)}`;
    case 'tron':
      return asset?.contract
        ? `tron:${o.address}?amount=${amt}&token=${asset.contract}`
        : `tron:${o.address}?amount=${amt}`;
    case 'ton':
      return `ton://transfer/${o.address}?amount=${amt}${asset?.contract ? `&jetton=${asset.contract}` : ''}&text=${o.memo ?? ''}`;
    default:
      return `ethereum:${asset?.contract ?? o.address}@1/transfer?address=${o.address}&amount=${amt}`;
  }
}

/** Amount in coins for a EUR total with the crypto markup, as a fixed-precision string. */
export function demoAmount(
  totalCents: number,
  asset: CryptoAssetId,
): { amount: string; rate: string } {
  const r = DEMO_RATES[asset] ?? { eur: 1, precision: 2 };
  const coins = ((totalCents / 100) * (1 + DEMO_MARKUP_PCT / 100)) / r.eur;
  const f = 10 ** r.precision;
  return { amount: (Math.ceil(coins * f) / f).toFixed(r.precision), rate: r.eur.toFixed(2) };
}

export function createDemoGhostClient(opts: DemoOptions = {}): GhostClient {
  const now = opts.now ?? Date.now;
  const random = opts.random ?? Math.random;
  const latency = opts.latencyMs ?? 350;
  const accounts = new Map<string, Account>();
  const deleted = new Set<string>();
  const sessions = new Map<string, Session>();
  /** Tokens ended in this run (never revived). */
  const ended = new Set<string>();
  const endSession = (token: string) => {
    sessions.delete(token);
    ended.add(token);
  };
  const pows = new Map<string, PowRec>();
  const regChallenges = new Map<string, string>();
  const signinChallenges = new Set<string>();
  let seq = 0;
  let orderNo = 100_400;

  const wait = (ms = latency) =>
    ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve();
  const rand = (alphabet: string, n: number) =>
    Array.from({ length: n }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
  const uuid = () => demoUuid(0xde000000 + ++seq, Math.floor(random() * 2 ** 40));

  /* ---------------------------------------------------------------- accounts + sessions */

  const ev = (
    at: number,
    kind: GhostEvent['kind'],
    orderNumber: string | null,
    amountCents: number | null = null,
  ): GhostEvent => ({
    id: `${at}-${orderNumber ?? 'acct'}-${kind}`,
    at: iso(at),
    kind,
    orderNumber,
    amountCents,
  });

  /** Two past orders (relative to now, so the eSIM is still valid whenever the account appears). */
  function seedOrders(a: Account): void {
    const t = now();
    const jp = DEMO_DESTINATIONS.find((d) => d.id === 'c:jp')!;
    const tr = DEMO_DESTINATIONS.find((d) => d.id === 'c:tr')!;
    const jp5 = jp.plans.find((p) => p.dataMb === 5 * 1024)!;
    const tr3 = tr.plans.find((p) => p.dataMb === 3 * 1024)!;
    a.orders.push(
      makeOrder({
        createdAt: t - 9 * DAY,
        destination: jp,
        plan: jp5,
        asset: 'btc-bitcoin',
        kind: 'seed-depleted',
        activatedAt: t - 7 * DAY - 5 * HOUR,
        usedMb: jp5.dataMb,
      }),
      makeOrder({
        createdAt: t - 20 * DAY,
        destination: tr,
        plan: tr3,
        asset: 'usdt-tron',
        kind: 'seed-expired',
      }),
    );
  }

  /** The seeded Japan eSIM renewed 3 times in 30 days: auto-renew paused at the safety cap. */
  function seedRenewCap(a: Account): void {
    const t = now();
    const jp = a.orders.find((o) => o.kind === 'seed-depleted');
    if (!jp) return;
    jp.renew = {
      on: false,
      mode: 'either',
      paused: 'cap_reached',
      pausedAt: t - 2 * DAY,
      history: [t - 25 * DAY, t - 16 * DAY, t - 2 * DAY],
      lastRenewedAt: t - 2 * DAY,
      confirmedAt: t - 28 * DAY,
    };
  }

  /** What a scenario handle adds to a new account (orders, passkeys, events). */
  function seedScenario(a: Account): void {
    const t = now();
    const sc = a.scenario;
    if (!sc) return;
    const es = DEMO_DESTINATIONS.find((d) => d.id === 'c:es')!;
    const es5 = es.plans.find((p) => p.dataMb === 5 * 1024) ?? es.plans[0]!;
    const end = END_STATE[sc];
    if (end) {
      const o = makeOrder({
        createdAt: t - 3 * HOUR,
        destination: es,
        plan: es5,
        asset: 'usdt-tron',
        kind: 'seed-state',
      });
      o.endState = end;
      if (end === 'refunded') {
        o.refundAddress = `${DEMO_ADDRESS_PREFIX}TXyZrefundaddressforthedemo1`;
        o.refundedAt = t - HOUR;
      }
      a.orders.unshift(o);
    }
    if (sc === 'demo_passkeys_full')
      for (let i = 0; i < GHOST_MAX_PASSKEYS; i++)
        a.passkeys.push({
          id: uuid(),
          createdOn: day(t - (i + 1) * DAY),
          lastUsedOn: null,
          transports: ['internal', 'hybrid'],
          backedUp: true,
          credentialId: `demo-seeded-${i}`,
        });
    if (sc === 'demo_renewal' || sc === 'demo_events') {
      const jp = DEMO_DESTINATIONS.find((d) => d.id === 'c:jp')!;
      const of = a.orders.find((o) => o.kind === 'seed-depleted')!;
      const plan = jp.plans.find((p) => p.dataMb === of.plan.dataMb && p.days === of.plan.days)!;
      const n = makeOrder({
        createdAt: t - 2 * HOUR,
        destination: jp,
        plan,
        asset: null,
        kind: 'live-credit',
        usedMb: Math.round(plan.dataMb * 0.3),
      });
      n.renewal = { ofOrderNumber: of.number, delivery: 'same_esim' };
      a.orders.unshift(n);
      a.extraEvents.push(ev(t - 2 * HOUR, 'renewed', n.number, n.totalCents));
    }
    if (sc === 'demo_events') {
      const jp = a.orders.find((o) => o.kind === 'seed-depleted')!.number;
      const kinds: GhostEvent['kind'][] = [
        'payment_confirmed',
        'esim_ready',
        'esim_active',
        'data_80',
        'data_depleted',
        'expires_24h',
        'extended',
        'renew_paused',
        'topup_credited',
        'credit_refund_done',
      ];
      kinds.forEach((k, i) => {
        const account = k.startsWith('topup') || k.startsWith('credit');
        a.extraEvents.push(
          ev(
            t - (kinds.length - i) * 10 * MIN,
            k,
            account ? null : jp,
            account || k === 'payment_confirmed' ? 2500 : null,
          ),
        );
      });
    }
  }

  /**
   * `history`: an existing account (phrase sign-in of an unknown handle, a revived token) comes with
   * two past orders and the renewal-cap state; a NEW signup starts empty (no eSIM, so the header
   * doesn't say "Depleted" on a brand-new account). Scenario handles seed their own state.
   */
  function makeAccount(
    handle: string,
    proof: string | null,
    createdAt = now(),
    history = true,
  ): Account {
    const a: Account = {
      handle,
      proof,
      createdAt,
      passkeys: [],
      orders: [],
      otherDevices: 1,
      ledger: [],
      refundRequest: null,
      scenario: isScenario(handle) ? handle : null,
      extraEvents: [],
    };
    if (history || isScenario(handle)) {
      seedOrders(a);
      seedRenewCap(a);
    }
    seedScenario(a);
    accounts.set(handle, a);
    return a;
  }

  function newSession(a: Account, method: GhostSignInMethod): GhostSessionToken {
    const token = `${GHOST_TOKEN_PREFIX}demo.${a.handle}.${rand(B64URL, 32)}`;
    const t = now();
    const s: Session = {
      token,
      handle: a.handle,
      method,
      createdAt: t,
      expiresAt: t + GHOST_SESSION_DAYS * DAY,
    };
    sessions.set(token, s);
    return {
      token,
      expiresAt: iso(s.expiresAt),
      account: { handle: a.handle, createdOn: day(a.createdAt) },
    };
  }

  /** The signed-in account, or 401. Revives a demo token after a JS reload (state is memory). */
  async function auth(): Promise<{ s: Session; a: Account }> {
    const token = await opts.getGhostToken?.();
    if (!token?.startsWith(GHOST_TOKEN_PREFIX)) return fail(401, 'unauthorized');
    let s = sessions.get(token);
    if (!s) {
      const m = /^ghost_demo\.([a-z0-9_-]{3,24})\.[A-Za-z0-9_-]+$/.exec(token);
      if (!m || ended.has(token) || deleted.has(m[1]!)) return fail(401, 'unauthorized');
      const handle = m[1]!;
      if (!accounts.has(handle)) makeAccount(handle, null, now() - 2 * DAY);
      // Not a "recent" sign-in: passkey add, refund address and deletion ask to sign in again.
      s = {
        token,
        handle,
        method: 'phrase',
        createdAt: now() - 2 * HOUR,
        expiresAt: now() + (GHOST_SESSION_DAYS - 1) * DAY,
      };
      sessions.set(token, s);
    }
    if (s.expiresAt <= now()) {
      endSession(token);
      return fail(401, 'unauthorized');
    }
    const a = accounts.get(s.handle);
    if (!a) return fail(401, 'unauthorized');
    return { s, a };
  }

  const recent = (s: Session) => now() - s.createdAt <= GHOST_RECENT_SIGNIN_MINUTES * MIN;
  const needRecent = (s: Session) => {
    if (!recent(s)) fail(401, 'unauthorized', 'reauth_required');
  };

  /* ---------------------------------------------------------------- proof-of-work */

  function challenge(action: GhostPowChallenge['action'], handle?: string): GhostPowChallenge {
    const n = Math.floor(random() * (DEMO_POW_MAX + 1));
    const expiresAt = now() + POW_TTL;
    const salt = `${rand('0123456789abcdef', 24)}?expires=${Math.floor(expiresAt / 1000)}&action=${action}${handle ? '&acct=demo' : ''}`;
    const c = hex(salt + String(n));
    const signature = hex(`demo-signature:${c}`);
    pows.set(c, { action, salt, signature, expiresAt, used: false, handle });
    return {
      algorithm: 'SHA-256',
      challenge: c,
      maxnumber: DEMO_POW_MAX,
      salt,
      signature,
      expiresAt: iso(expiresAt),
      action,
    };
  }

  function verifyPow(p: GhostPow | undefined, action: PowRec['action'], handle?: string): void {
    const rec = p && pows.get(p.challenge);
    if (
      !p ||
      !rec ||
      rec.used ||
      rec.action !== action ||
      rec.expiresAt < now() ||
      rec.salt !== p.salt ||
      rec.signature !== p.signature ||
      (action === 'checkout' && rec.handle !== handle) ||
      hex(p.salt + String(p.number)) !== p.challenge
    )
      fail(422, 'captcha_failed');
    rec!.used = true;
  }

  /* ---------------------------------------------------------------- orders */

  function makeOrder(o: {
    createdAt: number;
    destination: { id: string; name: string };
    plan: {
      dataMb: number;
      days: number;
      prices: { EUR: number };
      kind?: 'data' | 'daily';
      dailyMb?: number;
      throttleKbps?: number;
    };
    asset: CryptoAssetId | null;
    kind: OrderRec['kind'];
    type?: OrderRec['type'];
    activatedAt?: number;
    usedMb?: number;
  }): OrderRec {
    const id = uuid();
    const number = `DEMO-${++orderNo}`;
    const asset = o.asset ? DEMO_ASSETS.find((a) => a.id === o.asset)! : null;
    const { amount, rate } = o.asset
      ? demoAmount(o.plan.prices.EUR, o.asset)
      : { amount: '0', rate: '0' };
    const tag = rand(UPPER, 4);
    const daily = o.plan.kind === 'daily';
    return {
      id,
      number,
      createdAt: o.createdAt,
      type: o.type ?? 'esim',
      payWith: o.asset ? 'crypto' : 'credit',
      destination: { id: o.destination.id, name: o.destination.name },
      plan: {
        dataMb: o.plan.dataMb,
        days: o.plan.days,
        kind: daily ? 'daily' : 'data',
        dailyMb: daily ? (o.plan.dailyMb ?? null) : null,
        throttleKbps: daily ? (o.plan.throttleKbps ?? null) : null,
      },
      totalCents: o.plan.prices.EUR,
      asset: o.asset,
      invoiceId: uuid(),
      address: asset ? fakeAddress(asset.network, id) : '',
      memo: asset?.network === 'ton' ? `DEMO${rand(UPPER, 6)}` : null,
      amount,
      rate,
      txHash: `demo${charsFrom(`tx:${id}`, '0123456789abcdef', 60)}`,
      code: `DEMO-${tag}`,
      iccid: `8999${String(Math.floor(random() * 1e8)).padStart(8, '0')}${String(Math.floor(random() * 1e8)).padStart(8, '0')}`,
      kind: o.kind,
      activatedAt: o.activatedAt,
      usedMb: o.usedMb,
      refundAddress: null,
      auto: daily ? { on: false, days: null, paused: null, pausedAt: null } : undefined,
    };
  }

  /** When the order reached `fulfilled` (live orders), else null. */
  function fulfilledAt(o: OrderRec): number | null {
    if (o.kind === 'live') return o.createdAt + DEMO_TIMELINE.fulfilled;
    if (o.kind === 'live-credit') return o.createdAt + DEMO_CREDIT_FULFIL_MS;
    if (o.kind === 'live-topup') return o.createdAt + DEMO_TOPUP_TIMELINE.credited;
    return null;
  }

  function stateOf(o: OrderRec): GhostOrderState {
    if (o.kind === 'seed-depleted') return 'fulfilled';
    if (o.kind === 'seed-expired') return 'expired';
    if (o.kind === 'seed-state') return o.endState ?? 'failed';
    const age = now() - o.createdAt;
    if (o.kind === 'live' && o.endState) {
      if (age >= DEMO_TIMELINE.paid) return o.endState;
      if (age >= DEMO_TIMELINE.confirming) return 'confirming';
      return 'awaiting_payment';
    }
    if (o.kind === 'live-credit') return age >= DEMO_CREDIT_FULFIL_MS ? 'fulfilled' : 'paid';
    if (o.kind === 'live-topup') {
      if (age >= DEMO_TOPUP_TIMELINE.credited) return 'fulfilled';
      if (age >= DEMO_TOPUP_TIMELINE.confirming) return 'confirming';
      return 'awaiting_payment';
    }
    if (age >= DEMO_TIMELINE.fulfilled) return 'fulfilled';
    if (age >= DEMO_TIMELINE.paid) return 'paid';
    if (age >= DEMO_TIMELINE.confirming) return 'confirming';
    return 'awaiting_payment';
  }

  function summary(o: OrderRec): GhostOrderSummary {
    return {
      id: o.id,
      number: o.number,
      type: o.type,
      state: stateOf(o),
      createdAt: iso(o.createdAt),
      destination: { ...o.destination },
      plan: { ...o.plan },
      totalCents: o.totalCents,
      currency: 'EUR',
      payWith: o.payWith,
      asset: o.asset,
      // Like the API: only on fulfilled data-plan / Nonstop eSIM orders.
      autoRenew: (() => {
        const r = autoRenewOf(o);
        return r ? { on: r.on } : null;
      })(),
      autoExtend: (() => {
        const x = autoExtendOf(o);
        return x ? { on: x.on } : null;
      })(),
    };
  }

  function invoiceOf(o: OrderRec, state: GhostOrderState): CryptoInvoice | null {
    if (!o.asset) return null;
    const asset = DEMO_ASSETS.find((a) => a.id === o.asset)!;
    const tl =
      o.kind === 'live-topup'
        ? { confirming: DEMO_TOPUP_TIMELINE.confirming, paid: DEMO_TOPUP_TIMELINE.credited }
        : DEMO_TIMELINE;
    const required = asset.confirmationsRequired;
    const expiresAt = o.createdAt + DEMO_QUOTE_MINUTES * MIN;
    const age = now() - o.createdAt;
    let status: CryptoInvoice['status'] = 'awaiting_payment';
    let received = false;
    let confirmations = 0;
    let paidAt: string | null = null;
    let receivedAmount = o.amount;
    if (state === 'expired') {
      // A late payment, seen after the quote window: the refund-address form applies.
      status = 'expired';
      received = true;
      confirmations = required;
    } else if (state === 'underpaid') {
      // 80 % of the amount arrived.
      status = 'underpaid';
      received = true;
      confirmations = required;
      receivedAmount = o.asset ? demoAmount(Math.floor(o.totalCents * 0.8), o.asset).amount : '0';
    } else if (state === 'canceled') {
      status = 'expired';
    } else if (state === 'held' || state === 'failed' || state === 'refunded') {
      status = 'paid';
      received = true;
      confirmations = required;
      paidAt = iso(o.createdAt + tl.paid);
    } else if (state === 'confirming') {
      status = 'confirming';
      received = true;
      const span = tl.paid - tl.confirming;
      confirmations = Math.min(required - 1, Math.floor(((age - tl.confirming) / span) * required));
    } else if (state === 'paid' || state === 'fulfilled') {
      status = 'paid';
      received = true;
      confirmations = required;
      paidAt = iso(o.kind.startsWith('live') ? o.createdAt + tl.paid : o.createdAt + 12 * MIN);
    }
    return {
      id: o.invoiceId,
      orderId: o.id,
      asset: o.asset,
      network: asset.network,
      address: o.address,
      memo: o.memo,
      amount: o.amount,
      fiatAmountCents: o.totalCents,
      fiatCurrency: 'EUR',
      markupPct: DEMO_MARKUP_PCT,
      rate: o.rate,
      rateAt: iso(o.createdAt - 4 * MIN),
      paymentUri: paymentUri(o, asset.network),
      status,
      expiresAt: iso(expiresAt),
      receivedAmount: received ? receivedAmount : null,
      txHash: received ? o.txHash : null,
      explorerUrl: null,
      confirmations: Math.max(0, confirmations),
      confirmationsRequired: required,
      paidAt,
    };
  }

  /** Provider-side eSIM state by the clock (ready → installed → active), seeds fixed. */
  function esimStateOf(o: OrderRec): {
    state: GhostEsimState;
    at: number | null;
    activatedAt: number | null;
  } {
    if (o.kind === 'seed-depleted')
      return { state: 'depleted', at: now() - 2 * DAY, activatedAt: o.activatedAt ?? null };
    const f = fulfilledAt(o);
    if (f === null) return { state: 'ready', at: null, activatedAt: null };
    const t = now();
    const active = f + DEMO_ESIM_TIMELINE.active;
    if (t >= active) {
      if (t >= active + o.plan.days * DAY)
        return { state: 'expired', at: active + o.plan.days * DAY, activatedAt: active };
      // A data plan used up at the simulated rate (Nonstop never runs out).
      const usedUpAt = active + (o.plan.dataMb / DEMO_MB_PER_S) * 1000;
      if (o.plan.kind === 'data' && o.usedMb === undefined && t >= usedUpAt)
        return { state: 'depleted', at: usedUpAt, activatedAt: active };
      return { state: 'active', at: active, activatedAt: active };
    }
    if (t >= f + DEMO_ESIM_TIMELINE.installed)
      return { state: 'installed', at: f + DEMO_ESIM_TIMELINE.installed, activatedAt: null };
    return { state: 'ready', at: f, activatedAt: null };
  }

  function usedOf(o: OrderRec, activatedAt: number | null): number {
    if (o.usedMb !== undefined) return o.usedMb;
    if (!activatedAt) return 0;
    return Math.floor(((now() - activatedAt) / 1000) * DEMO_MB_PER_S);
  }

  function esimOf(o: OrderRec): GhostEsim {
    const total = o.plan.dataMb;
    const st = esimStateOf(o);
    const activated = st.activatedAt;
    const used = Math.min(total, usedOf(o, activated));
    return {
      state: st.state,
      stateUpdatedAt: st.at ? iso(st.at) : null,
      activationCode: `LPA:1$${DEMO_SMDP}$${o.code}`,
      smdpAddress: DEMO_SMDP,
      matchingId: o.code,
      confirmationCode: null,
      iccid: o.iccid,
      status: activated ? 'active' : 'ready',
      dataTotalMb: total,
      dataUsedMb: used,
      dataLeftMb: total - used,
      validityDays: o.plan.days,
      activatedAt: activated ? iso(activated) : null,
      expiresAt: activated ? iso(activated + o.plan.days * DAY) : null,
      usageAt: activated ? iso(Math.max(activated, now() - 3 * HOUR)) : null,
    };
  }

  /* ---------------------------------------------------------------- credit */

  const balanceOf = (a: Account) => a.ledger.reduce((x, r) => x + r.amountCents, 0);
  let ledgerSeq = 0;
  const ledger = (
    a: Account,
    row: Omit<LedgerRow, 'id' | 'topupId'> & { topupId?: number | null },
  ) => a.ledger.push({ id: ++ledgerSeq, topupId: null, ...row });

  const nonstopOf = (destinationId: string) =>
    DEMO_DESTINATIONS.find((d) => d.id === destinationId)?.nonstop ?? null;

  const extendPrice = (o: OrderRec, days: number | null) =>
    days
      ? (nonstopOf(o.destination.id)?.plans.find((p) => p.days === days)?.prices.EUR ?? null)
      : null;

  /** Credits paid top-ups and resumes auto-extends paused for short credit. */
  function settle(a: Account): void {
    for (const o of a.orders)
      if (o.type === 'credit_topup' && !o.credited && stateOf(o) === 'fulfilled') {
        o.credited = true;
        ledger(a, {
          kind: 'topup',
          amountCents: o.totalCents,
          at: o.createdAt + DEMO_TOPUP_TIMELINE.credited,
          orderNumber: o.number,
        });
      }
    renewDue(a);
    for (const o of a.orders)
      if (o.auto?.paused === 'insufficient_credit') {
        const price = extendPrice(o, o.auto.days);
        if (price !== null && balanceOf(a) >= price) {
          o.auto.paused = null;
          o.auto.pausedAt = null;
          o.auto.on = true;
        }
      }
  }

  function autoExtendOf(o: OrderRec): GhostAutoExtend | null {
    if (!o.auto || o.plan.kind !== 'daily' || stateOf(o) !== 'fulfilled') return null;
    const st = esimStateOf(o);
    const ns = nonstopOf(o.destination.id);
    return {
      on: o.auto.on,
      days: o.auto.days,
      allowedDays: ns ? ns.plans.map((p) => p.days) : [],
      priceCents: o.auto.on || o.auto.paused ? extendPrice(o, o.auto.days) : null,
      paused: o.auto.paused,
      pausedAt: o.auto.pausedAt ? iso(o.auto.pausedAt) : null,
      lastExtendedAt: null,
      endsAt: st.activatedAt ? iso(st.activatedAt + o.plan.days * DAY) : null,
    };
  }

  function full(o: OrderRec): GhostOrder {
    const s = summary(o);
    return {
      ...s,
      invoice: invoiceOf(o, s.state),
      esim: s.state === 'fulfilled' && o.type === 'esim' ? esimOf(o) : null,
      refund:
        o.refundAddress || o.refundedAt
          ? {
              address: o.refundAddress,
              refundedAt: o.refundedAt ? iso(o.refundedAt) : null,
            }
          : null,
      credit:
        o.type === 'credit_topup'
          ? { amountCents: o.totalCents, credited: s.state === 'fulfilled' }
          : null,
      autoExtend: autoExtendOf(o),
      autoRenew: autoRenewOf(o),
      renewal: o.renewal ? { ...o.renewal } : null,
    };
  }

  const RENEW_LEAD = 15 * MIN;
  const renewCount = (r: RenewRec) =>
    r.history.filter((x) => x > Math.max(r.confirmedAt, now() - GHOST_AUTO_RENEW_CAP_DAYS * DAY))
      .length;

  /** Data-plan auto-renew view (present on fulfilled data-plan eSIM orders). */
  function autoRenewOf(o: OrderRec): GhostOrder['autoRenew'] {
    if (o.type !== 'esim' || o.plan.kind !== 'data' || stateOf(o) !== 'fulfilled') return null;
    const r = o.renew;
    const e = esimOf(o);
    const exp = e.expiresAt ? Date.parse(e.expiresAt) : null;
    return {
      on: Boolean(r?.on),
      mode: r?.mode ?? 'either',
      priceCents: catalogPrice(o),
      paused: r?.paused ?? null,
      pausedAt: r?.pausedAt ? iso(r.pausedAt) : null,
      lastRenewedAt: r?.lastRenewedAt ? iso(r.lastRenewedAt) : null,
      nextCheck: r?.on && r.mode !== 'data' && exp ? iso(exp - RENEW_LEAD) : null,
      renewals: {
        count: r ? renewCount(r) : 0,
        max: GHOST_AUTO_RENEW_CAP,
        windowDays: GHOST_AUTO_RENEW_CAP_DAYS,
      },
    };
  }

  /** Today's list price of the same plan (null when it is no longer sold). */
  function catalogPrice(o: OrderRec): number | null {
    const d = DEMO_DESTINATIONS.find((x) => x.id === o.destination.id);
    return (
      d?.plans.find((p) => p.dataMb === o.plan.dataMb && p.days === o.plan.days)?.prices.EUR ?? null
    );
  }

  /**
   * Due renewals (like the API's job): `data` when the eSIM is used up, `expiry` 15 min before
   * it ends, `either` whichever first. Cap 3 in 30 days → cap_reached; short credit →
   * insufficient_credit (resumes when credit covers it). Demo eSIMs take no top-ups, so a renewal
   * is a NEW eSIM paid from credit, and the setting moves to it.
   */
  function renewDue(a: Account): void {
    for (const o of [...a.orders]) {
      const r = o.renew;
      if (!r || o.type !== 'esim' || o.plan.kind !== 'data' || stateOf(o) !== 'fulfilled') continue;
      const price = catalogPrice(o);
      if (r.paused === 'insufficient_credit' && price !== null && balanceOf(a) >= price) {
        r.paused = null;
        r.pausedAt = null;
      }
      if (!r.on || r.paused) continue;
      const e = esimOf(o);
      const exp = e.expiresAt ? Date.parse(e.expiresAt) : null;
      const due =
        (r.mode !== 'expiry' && e.state === 'depleted') ||
        (r.mode !== 'data' && exp !== null && now() >= exp - RENEW_LEAD);
      if (!due) continue;
      const pause = (why: GhostAutoRenewPause) => {
        r.paused = why;
        r.pausedAt = now();
        if (why === 'cap_reached' || why === 'plan_unavailable') r.on = false;
      };
      if (price === null) {
        pause('plan_unavailable');
        continue;
      }
      if (renewCount(r) >= GHOST_AUTO_RENEW_CAP) {
        pause('cap_reached');
        continue;
      }
      if (balanceOf(a) < price) {
        pause('insufficient_credit');
        continue;
      }
      const d = DEMO_DESTINATIONS.find((x) => x.id === o.destination.id)!;
      const plan = d.plans.find((p) => p.dataMb === o.plan.dataMb && p.days === o.plan.days)!;
      const n = makeOrder({
        createdAt: now(),
        destination: d,
        plan,
        asset: null,
        kind: 'live-credit',
      });
      n.renewal = { ofOrderNumber: o.number, delivery: 'new_esim' };
      a.extraEvents.push(ev(now(), 'renewed', n.number, n.totalCents));
      n.renew = { ...r, history: [...r.history, now()], lastRenewedAt: now() };
      o.renew = undefined;
      ledger(a, { kind: 'spend', amountCents: -n.totalCents, at: now(), orderNumber: n.number });
      a.orders.unshift(n);
    }
  }

  /** Account events derived from the order timelines (oldest first; id = time + order). */
  function eventsOf(a: Account): GhostEvent[] {
    const out: GhostEvent[] = [];
    const t = now();
    const push = (
      at: number | null,
      kind: GhostEvent['kind'],
      o: OrderRec,
      amount = null as number | null,
    ) => {
      if (at !== null && at <= t)
        out.push({
          id: `${at}-${o.number}-${kind}`,
          at: iso(at),
          kind,
          orderNumber: o.number,
          amountCents: amount,
        });
    };
    for (const o of a.orders) {
      if (o.renew?.paused && o.renew.pausedAt) push(o.renew.pausedAt, 'renew_paused', o);
      if (o.auto?.paused && o.auto.pausedAt) push(o.auto.pausedAt, 'renew_paused', o);
      if (!o.kind.startsWith('live') || o.endState) continue;
      const f = fulfilledAt(o);
      if (o.type === 'credit_topup') {
        push(f, 'topup_credited', o, o.totalCents);
        continue;
      }
      if (o.kind === 'live')
        push(o.createdAt + DEMO_TIMELINE.paid, 'payment_confirmed', o, o.totalCents);
      push(f, 'esim_ready', o);
      if (f === null) continue;
      const active = f + DEMO_ESIM_TIMELINE.active;
      push(active, 'esim_active', o);
      // Simulated use (data plans with live usage): 80 % and used up.
      if (o.plan.kind === 'data' && o.usedMb === undefined) {
        push(active + ((o.plan.dataMb * 0.8) / DEMO_MB_PER_S) * 1000, 'data_80', o);
        push(active + (o.plan.dataMb / DEMO_MB_PER_S) * 1000, 'data_depleted', o);
      }
      push(active + o.plan.days * DAY - DAY, 'expires_24h', o);
    }
    for (const e of a.extraEvents) if (Date.parse(e.at) <= t) out.push(e);
    return out.sort((x, y) => Date.parse(x.at) - Date.parse(y.at) || x.id.localeCompare(y.id));
  }

  function creditOf(a: Account): GhostCreditResponse {
    settle(a);
    const t = now();
    const sources = ghostCreditFifo(
      a.ledger.map((r) => ({
        id: r.id,
        kind: r.kind,
        amountCents: r.amountCents,
        topupId: r.topupId,
        at: iso(r.at),
      })),
    );
    const refundable = sources
      .filter((x) => x.kind === 'topup' && x.unspentCents > 0 && Date.parse(x.at) + 14 * DAY > t)
      .map((x) => ({
        number: a.ledger.find((r) => r.id === x.id)?.orderNumber ?? '',
        refundableCents: x.unspentCents,
        until: iso(Date.parse(x.at) + 14 * DAY),
      }));
    return {
      balanceCents: balanceOf(a),
      currency: 'EUR',
      limits: {
        minTopupCents: DEMO_PLANS.credit.minTopupCents,
        maxTopupCents: DEMO_PLANS.credit.maxTopupCents,
        presetsCents: [...DEMO_PLANS.credit.presetsCents],
        topupAmountsCents: [...DEMO_PLANS.credit.presetsCents],
        maxBalanceCents: DEMO_PLANS.credit.maxBalanceCents,
        refundWindowDays: 14,
        expires: false,
      },
      pendingTopups: a.orders
        .filter(
          (o) =>
            o.type === 'credit_topup' && ['awaiting_payment', 'confirming'].includes(stateOf(o)),
        )
        .map((o) => ({
          orderId: o.id,
          number: o.number,
          amountCents: o.totalCents,
          state: stateOf(o),
        })),
      refundable: {
        cents: refundable.reduce((x, r) => x + r.refundableCents, 0),
        topups: refundable,
      },
      refundRequest: a.refundRequest,
      history: [...a.ledger]
        .sort((x, y) => y.at - x.at || y.id - x.id)
        .slice(0, 50)
        .map((r) => ({
          kind: r.kind,
          amountCents: r.amountCents,
          date: day(r.at),
          orderNumber: r.orderNumber,
        })),
    };
  }

  const PRIORITY: Record<GhostEsimState, number> = {
    active: 0,
    installed: 1,
    ready: 2,
    depleted: 3,
    expired: 4,
  };

  function statusOf(a: Account): GhostStatusResponse {
    const esims = a.orders
      .filter((o) => o.type === 'esim' && stateOf(o) === 'fulfilled')
      .map((o) => ({ o, e: esimOf(o) }))
      .sort((x, y) => PRIORITY[x.e.state] - PRIORITY[y.e.state] || y.o.createdAt - x.o.createdAt);
    const top = esims[0];
    if (!top) return { esim: null };
    const { o, e } = top;
    const gb = (mb: number) => `${Math.round((mb / 1024) * 10) / 10} GB`;
    const daysTxt = `${o.plan.days} day${o.plan.days === 1 ? '' : 's'}`;
    return {
      esim: {
        orderId: o.id,
        orderNumber: o.number,
        state: e.state,
        stateUpdatedAt: e.stateUpdatedAt,
        destination: { ...o.destination },
        planKind: o.plan.kind,
        planLabel:
          o.plan.kind === 'daily'
            ? `${o.destination.name} · Nonstop ${gb(o.plan.dailyMb ?? 0)} a day · ${daysTxt}`
            : `${o.destination.name} · ${gb(o.plan.dataMb)} · ${daysTxt}`,
        dataTotalMb: e.dataTotalMb,
        dataUsedMb: e.dataUsedMb,
        dataLeftMb: e.dataLeftMb,
        dailyMb: o.plan.dailyMb,
        expiresAt: e.expiresAt,
        usageAt: e.usageAt,
      },
    };
  }

  const ownOrder = (a: Account, id: string) =>
    a.orders.find((o) => o.id === id) ?? fail(404, 'not_found');

  /* ---------------------------------------------------------------- the client */

  const client: GhostClient = {
    async pow(input) {
      await wait(latency * 2);
      const action = input?.query?.action;
      if (action !== 'signup' && action !== 'signin') return fail(422, 'validation_failed');
      return challenge(action);
    },

    async checkoutPow() {
      await wait(latency * 2);
      const { a } = await auth();
      return challenge('checkout', a.handle);
    },

    async signup({ body }) {
      await wait();
      const handle = String(body.handle ?? '')
        .trim()
        .toLowerCase();
      if (!GHOST_HANDLE_RE.test(handle) || !isHex64(body.phraseProof))
        return fail(422, 'validation_failed');
      verifyPow(body.pow, 'signup');
      if (accounts.has(handle) || isReservedGhostHandle(handle))
        return fail(409, 'conflict', 'handle_unavailable');
      deleted.delete(handle);
      return newSession(makeAccount(handle, body.phraseProof, now(), false), 'signup');
    },

    async phraseSignin({ body }) {
      await wait();
      const handle = String(body.handle ?? '')
        .trim()
        .toLowerCase();
      if (!GHOST_HANDLE_RE.test(handle) || !isHex64(body.phraseProof))
        return fail(422, 'validation_failed');
      verifyPow(body.pow, 'signin');
      let a = accounts.get(handle);
      if (!a) {
        // Demo: an unknown handle signs in and is remembered (any well-formed phrase).
        if (isReservedGhostHandle(handle)) return fail(401, 'unauthorized');
        deleted.delete(handle);
        a = makeAccount(handle, body.phraseProof, now() - 30 * DAY);
      } else if (a.proof === null) {
        a.proof = body.phraseProof;
      } else if (a.proof !== body.phraseProof) {
        return fail(401, 'unauthorized');
      }
      return newSession(a, 'phrase');
    },

    passkey: {
      async registerOptions() {
        await wait();
        const { s, a } = await auth();
        needRecent(s);
        if (a.passkeys.length >= GHOST_MAX_PASSKEYS) return fail(409, 'conflict', 'passkey_limit');
        const challengeId = uuid();
        regChallenges.set(challengeId, a.handle);
        return {
          challengeId,
          publicKey: {
            challenge: rand(B64URL, 43),
            rp: { id: GHOST_RP_ID, name: 'GhostBee' },
            user: { id: rand(B64URL, 22), name: a.handle, displayName: a.handle },
            pubKeyCredParams: [
              { type: 'public-key', alg: -7 },
              { type: 'public-key', alg: -257 },
            ],
            timeout: 120_000,
            attestation: 'none',
            authenticatorSelection: {
              residentKey: 'required',
              requireResidentKey: true,
              userVerification: 'preferred',
            },
            excludeCredentials: a.passkeys.map((p) => ({
              type: 'public-key' as const,
              id: p.credentialId,
            })),
          },
        };
      },

      async registerVerify({ body }) {
        await wait();
        const { s, a } = await auth();
        needRecent(s);
        if (regChallenges.get(body.challengeId) !== a.handle) return fail(422, 'validation_failed');
        regChallenges.delete(body.challengeId);
        if (a.passkeys.length >= GHOST_MAX_PASSKEYS) return fail(409, 'conflict', 'passkey_limit');
        if (
          a.scenario === 'demo_passkey_exists' ||
          [...accounts.values()].some((x) =>
            x.passkeys.some((p) => p.credentialId === body.credential.id),
          )
        )
          return fail(409, 'conflict', 'passkey_exists');
        const p: PasskeyRec = {
          id: uuid(),
          createdOn: day(now()),
          lastUsedOn: null,
          transports: body.credential.response.transports ?? ['internal', 'hybrid'],
          backedUp: true,
          credentialId: body.credential.id,
        };
        a.passkeys.push(p);
        const { credentialId: _c, ...dto } = p;
        return dto;
      },

      async signinOptions() {
        await wait();
        const challengeId = uuid();
        signinChallenges.add(challengeId);
        return {
          challengeId,
          publicKey: {
            challenge: rand(B64URL, 43),
            rpId: GHOST_RP_ID,
            timeout: 120_000,
            userVerification: 'preferred',
            allowCredentials: [],
          },
        };
      },

      async signinVerify({ body }) {
        await wait();
        if (!signinChallenges.delete(body.challengeId)) return fail(401, 'unauthorized');
        for (const a of accounts.values()) {
          const p = a.passkeys.find((x) => x.credentialId === body.credential.id);
          if (p) {
            p.lastUsedOn = day(now());
            return newSession(a, 'passkey');
          }
        }
        return fail(401, 'unauthorized');
      },

      async remove({ params }) {
        await wait();
        const { s, a } = await auth();
        needRecent(s);
        const i = a.passkeys.findIndex((p) => p.id === params.id);
        if (i < 0) return fail(404, 'not_found');
        a.passkeys.splice(i, 1);
        return { ok: true as const };
      },
    },

    async session() {
      await wait();
      const { s, a } = await auth();
      const others = [...sessions.values()].filter(
        (x) => x.handle === a.handle && x.token !== s.token && x.expiresAt > now(),
      ).length;
      return {
        account: { handle: a.handle, createdOn: day(a.createdAt) },
        session: {
          method: s.method,
          createdAt: iso(s.createdAt),
          expiresAt: iso(s.expiresAt),
          recent: recent(s),
        },
        otherSessions: others + a.otherDevices,
        passkeys: a.passkeys.map(({ credentialId: _c, ...p }) => p),
      };
    },

    async signOut() {
      await wait();
      const { s } = await auth();
      endSession(s.token);
      return { ok: true as const };
    },

    async signOutAll() {
      await wait();
      const { a } = await auth();
      let revoked = a.otherDevices;
      for (const [k, x] of sessions)
        if (x.handle === a.handle) {
          endSession(k);
          revoked++;
        }
      a.otherDevices = 0;
      return { revoked };
    },

    async rotatePhrase({ body }) {
      await wait();
      const { s, a } = await auth();
      if (!isHex64(body.currentPhraseProof) || !isHex64(body.newPhraseProof))
        return fail(422, 'validation_failed');
      // Like the API: the same phrase first (422), then a wrong current phrase (401 `phrase`, not
      // an expired session).
      if (body.newPhraseProof === body.currentPhraseProof)
        return fail(422, 'validation_failed', 'same_phrase');
      if (a.proof !== null && a.proof !== body.currentPhraseProof)
        return fail(401, 'unauthorized', 'phrase');
      if (body.newPhraseProof === a.proof) return fail(422, 'validation_failed', 'same_phrase');
      a.proof = body.newPhraseProof;
      let revokedSessions = a.otherDevices;
      for (const [k, x] of sessions)
        if (x.handle === a.handle && k !== s.token) {
          endSession(k);
          revokedSessions++;
        }
      a.otherDevices = 0;
      const removedPasskeys = a.passkeys.length;
      a.passkeys = [];
      return { ok: true as const, revokedSessions, removedPasskeys };
    },

    async deleteAccount(input) {
      await wait();
      const { s, a } = await auth();
      needRecent(s);
      settle(a);
      const balanceCents = balanceOf(a);
      if (balanceCents > 0 && !input?.query?.forfeitCredit)
        throw new DemoApiError(409, 'conflict', { reason: 'credit_balance', balanceCents });
      accounts.delete(a.handle);
      deleted.add(a.handle);
      for (const [k, x] of sessions) if (x.handle === a.handle) endSession(k);
      return { ok: true as const };
    },

    async plans() {
      await wait();
      return structuredCloneish({ ...DEMO_PLANS, featured: DEMO_FEATURED });
    },

    async checkout({ body }) {
      await wait();
      const { a } = await auth();
      verifyPow(body.pow, 'checkout', a.handle);
      settle(a);
      const d = DEMO_DESTINATIONS.find((x) => x.id === body.destinationId);
      if (!d) return fail(409, 'destination_unavailable');
      const data = d.plans.find((p) => p.id === body.planId);
      const daily = d.nonstop?.plans.find((p) => p.id === body.planId);
      if (!data && !daily) return fail(409, 'plan_unavailable');
      // Like the API (orders.ts ghostPlanFor): a data plan takes no other length; a Nonstop plan
      // needs `days`, and an unknown length answers the allowed ones.
      if (data && body.days !== undefined && body.days !== data.days)
        throw new DemoApiError(422, 'validation_failed', {
          'body.days': ['Only for Nonstop plans'],
        });
      if (daily && body.days === undefined)
        throw new DemoApiError(422, 'validation_failed', {
          'body.days': ['Required for a Nonstop plan'],
        });
      let plan: Parameters<typeof makeOrder>[0]['plan'];
      if (daily) {
        const pick = d.nonstop!.plans.find((p) => p.days === body.days);
        if (!pick)
          throw new DemoApiError(422, 'validation_failed', {
            'body.days': ['not_offered'],
            allowedDays: d.nonstop!.plans.map((p) => p.days),
          });
        plan = { ...pick, kind: 'daily' };
      } else plan = { ...data!, kind: 'data' };
      const payWith = body.payWith ?? 'crypto';
      if (payWith === 'credit') {
        const balanceCents = balanceOf(a);
        if (balanceCents < plan.prices.EUR)
          throw new DemoApiError(409, 'insufficient_credit', {
            reason: 'ghost_credit',
            shortCents: plan.prices.EUR - balanceCents,
            balanceCents,
            totalCents: plan.prices.EUR,
          });
        const o = makeOrder({
          createdAt: now(),
          destination: d,
          plan,
          asset: null,
          kind: 'live-credit',
        });
        ledger(a, { kind: 'spend', amountCents: -o.totalCents, at: now(), orderNumber: o.number });
        a.orders.unshift(o);
        return full(o);
      }
      if (!body.asset)
        throw new DemoApiError(422, 'validation_failed', {
          'body.asset': ['Required when payWith is crypto'],
        });
      const asset = DEMO_ASSETS.find((x) => x.id === body.asset);
      if (!asset?.enabled) return fail(409, 'crypto_unavailable');
      if (asset.minOrderEurCents > 0 && plan.prices.EUR < asset.minOrderEurCents)
        return fail(409, 'crypto_unavailable', 'below_minimum');
      const open = a.orders.filter(
        (o) => o.payWith === 'crypto' && stateOf(o) === 'awaiting_payment',
      ).length;
      if (open >= GHOST_MAX_OPEN_ORDERS) return fail(409, 'conflict', 'too_many_open_orders');
      const o = makeOrder({
        createdAt: now(),
        destination: d,
        plan,
        asset: asset.id,
        kind: 'live',
      });
      if (a.scenario) o.endState = END_STATE[a.scenario];
      a.orders.unshift(o);
      return full(o);
    },

    async status() {
      await wait();
      const { a } = await auth();
      settle(a);
      return statusOf(a);
    },

    async orders() {
      await wait();
      const { a } = await auth();
      settle(a);
      return {
        items: [...a.orders].sort((x, y) => y.createdAt - x.createdAt).map(summary),
      };
    },

    async order({ params }) {
      await wait();
      const { a } = await auth();
      settle(a);
      return full(ownOrder(a, params.id));
    },

    async refundAddress({ params, body }) {
      await wait();
      const { s, a } = await auth();
      needRecent(s);
      const o = ownOrder(a, params.id);
      const address = String(body.address ?? '').trim();
      if (o.refundedAt) return fail(409, 'conflict', 'already_refunded');
      if (o.payWith === 'credit') return fail(409, 'conflict', 'paid_from_credit');
      if (address.length < 20 || address.length > 120) return fail(422, 'validation_failed');
      if (a.scenario === 'demo_refund_locked') return fail(409, 'conflict', 'refund_locked');
      if (!wantsRefundAddress(full(o))) return fail(409, 'conflict');
      o.refundAddress = address;
      return full(o);
    },

    async autoExtend({ params, body }) {
      await wait();
      const { s, a } = await auth();
      settle(a);
      const o = ownOrder(a, params.id);
      if (o.plan.kind !== 'daily' || !o.auto) return fail(409, 'conflict', 'not_nonstop');
      const st = stateOf(o) === 'fulfilled' ? esimStateOf(o).state : null;
      if (!st || st === 'expired' || st === 'depleted')
        return fail(409, 'conflict', 'esim_not_eligible');
      if (!body.on) {
        o.auto = { on: false, days: o.auto.days, paused: null, pausedAt: null };
        return full(o);
      }
      needRecent(s);
      const allowed = nonstopOf(o.destination.id)?.plans.map((p) => p.days) ?? [];
      if (!body.days || !allowed.includes(body.days))
        throw new DemoApiError(422, 'validation_failed', {
          'body.days': ['not_offered'],
          allowedDays: allowed,
        });
      const price = extendPrice(o, body.days) ?? 0;
      // Demo shortcut: short credit pauses at once (the real API pauses when the extension is due).
      const short = balanceOf(a) < price;
      // Like the API: the setting stays ON while paused (it resumes after a top-up).
      o.auto = {
        on: true,
        days: body.days,
        paused: short ? 'insufficient_credit' : null,
        pausedAt: short ? now() : null,
      };
      return full(o);
    },

    async autoRenew({ params, body }) {
      await wait();
      const { s, a } = await auth();
      settle(a);
      const o = ownOrder(a, params.id);
      if (o.type !== 'esim' || o.plan.kind !== 'data')
        return fail(409, 'conflict', 'not_data_plan');
      const st = stateOf(o) === 'fulfilled' ? esimStateOf(o).state : null;
      if (!st || st === 'expired') return fail(409, 'conflict', 'esim_not_eligible');
      const prev = o.renew;
      if (!body.on) {
        o.renew = prev ? { ...prev, on: false, paused: null, pausedAt: null } : undefined;
        return full(o);
      }
      needRecent(s);
      // Turning it on (again) confirms: the cap counts renewals from now.
      o.renew = {
        on: true,
        mode: body.mode ?? prev?.mode ?? 'either',
        paused: null,
        pausedAt: null,
        history: prev?.history ?? [],
        lastRenewedAt: prev?.lastRenewedAt ?? null,
        confirmedAt: now(),
      };
      settle(a);
      return full(a.orders.find((x) => x.id === o.id)!);
    },

    async events(input) {
      await wait();
      const { a } = await auth();
      settle(a);
      const all = eventsOf(a);
      const since = input?.query?.since;
      const after = since ? all.filter((e) => e.id > since) : all.slice(-50);
      const items = after.slice(0, 50);
      return {
        items,
        cursor: items.length ? items[items.length - 1]!.id : (since ?? '0'),
        more: after.length > items.length,
      };
    },

    credit: {
      async get() {
        await wait();
        const { a } = await auth();
        return creditOf(a);
      },

      async topup({ body }) {
        await wait();
        const { a } = await auth();
        verifyPow(body.pow, 'checkout', a.handle);
        const amount = Number(body.amountCents);
        const { minTopupCents, maxTopupCents } = DEMO_PLANS.credit;
        if (!ghostTopupAmountOk(amount, minTopupCents, maxTopupCents))
          throw new DemoApiError(422, 'validation_failed', {
            'body.amountCents': ['out_of_range'],
            minTopupCents,
            maxTopupCents,
          });
        const asset = DEMO_ASSETS.find((x) => x.id === body.asset);
        if (!asset?.enabled) return fail(409, 'crypto_unavailable');
        if (asset.minOrderEurCents > 0 && amount < asset.minOrderEurCents)
          return fail(409, 'crypto_unavailable', 'below_minimum');
        const c = creditOf(a);
        const pending = c.pendingTopups.reduce((x, p) => x + p.amountCents, 0);
        if (c.balanceCents + pending + amount > c.limits.maxBalanceCents)
          throw new DemoApiError(409, 'conflict', {
            reason: 'credit_limit',
            maxBalanceCents: c.limits.maxBalanceCents,
            balanceCents: c.balanceCents,
            pendingCents: pending,
          });
        const o = makeOrder({
          createdAt: now(),
          destination: { id: 'ghost-credit', name: 'GhostBee credit' },
          plan: { dataMb: 0, days: 0, prices: { EUR: amount } },
          asset: asset.id,
          kind: 'live-topup',
          type: 'credit_topup',
        });
        a.orders.unshift(o);
        return full(o);
      },

      async refundRequest() {
        await wait();
        const { s, a } = await auth();
        needRecent(s);
        const c = creditOf(a);
        // Like the API: an open request is returned as is (201), never an error.
        if (a.refundRequest?.status === 'open')
          return { request: { ...a.refundRequest, refundableCents: c.refundable.cents } };
        if (c.refundable.cents <= 0) return fail(409, 'conflict', 'nothing_refundable');
        a.refundRequest = { status: 'open', requestedOn: day(now()) };
        return { request: { ...a.refundRequest, refundableCents: c.refundable.cents } };
      },
    },
  };
  return client;
}

/** JSON copy (Hermes has structuredClone only in recent versions; the data is plain JSON). */
const structuredCloneish = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
