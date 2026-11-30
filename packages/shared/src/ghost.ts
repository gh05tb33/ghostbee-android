import { z } from 'zod';
import { PasskeyAssertion, PasskeyAttestation } from './api/admin-passkeys';
import { CryptoAsset, CryptoAssetId, CryptoInvoice } from './api/crypto';
import { DateOnly, QueryBool, Timestamp, Uuid } from './common';

/**
 * GhostBee, formerly Roambee Ghost (ADR 0135, docs/plans/ghost.md phase 2): accounts without
 * email or phone, crypto
 * only, no analytics. Its own auth (never Supabase): a handle, a 12-word recovery phrase that never
 * leaves the device in clear, optional passkeys (RP ID ghostbee.io) and opaque session tokens
 * sent as `Authorization: Bearer ghost_<token>`. Abuse control is an ALTCHA-style proof-of-work.
 *
 * The protocol (also in docs/runbooks/ghost.md, "Client protocol"):
 *
 * - **Phrase proof (v2, bound to the handle).** `normaliseGhostPhrase(phrase)` = NFKD, lower
 *   case, words split on any whitespace and joined with one ASCII space; the handle is lower-cased.
 *   `phraseProof = hex(SHA-256(UTF-8("roambee-ghost-v2" ‖ handle ‖ "\n" ‖ normalised phrase)))`:
 *   64 lowercase hex characters. The server stores `HMAC-SHA256(server pepper, phraseProof)`
 *   and never sees the words.
 * - **Proof-of-work.** `GET /ghost/pow?action=signup|signin` (public) or `GET /ghost/checkout/pow`
 *   (signed in; bound to the account) gives `{ algorithm, challenge, maxnumber, salt, signature,
 *   action }`. Find the integer `n` in [0, maxnumber] with `hex(SHA-256(UTF-8(salt + String(n))))
 *   === challenge`, then send `{ algorithm, challenge, number: n, salt, signature }` as `pow`. Each
 *   solution is accepted once, for its action only, until `expiresAt`.
 * - **Sessions.** `token` from signup / sign-in → `Authorization: Bearer <token>` (it already starts
 *   with `ghost_`). 30 days; revocable.
 */

/* ------------------------------------------------------------------ protocol constants */

/**
 * Domain separator of the phrase proof (v2: the handle is part of the proof). A wire constant: it
 * keeps the old name after the GhostBee rename, since changing it would change every phrase proof.
 */
export const GHOST_PHRASE_DOMAIN = 'roambee-ghost-v2';
/** Public base of the Ghost API (the app and the site call only this). */
export const GHOST_API_BASE = 'https://ghostbee.io/api/v1';
/** Bearer prefix of a Ghost session token (never a Supabase JWT). */
export const GHOST_TOKEN_PREFIX = 'ghost_';
/** Session lifetime. */
export const GHOST_SESSION_DAYS = 30;
/**
 * A session at most this old counts as a "recent sign-in": adding a passkey and deleting the
 * account need one (a stolen old token cannot lock the owner out).
 */
export const GHOST_RECENT_SIGNIN_MINUTES = 10;
/** Passkeys per account. */
export const GHOST_MAX_PASSKEYS = 10;
/** Unpaid Ghost orders an account may have open at once. */
export const GHOST_MAX_OPEN_ORDERS = 3;

/* ------------------------------------------------------------------ prepaid credit (EUR) */

/**
 * GhostBee prepaid credit (ADR 0135 amendment 2026-11-29 "credit + Nonstop"; owner 2026-11-29):
 * a top-up is any whole-euro amount from €25 to €2,000 (app settings `ghost.credit.minTopupCents`
 * / `maxTopupCents`); the app offers these presets.
 */
export const GHOST_CREDIT_MIN_TOPUP_CENTS = 2_500;
export const GHOST_CREDIT_MAX_TOPUP_CENTS = 200_000;
export const GHOST_CREDIT_TOPUP_PRESETS = [
  2500, 5000, 10000, 25000, 50000, 100000, 200000,
] as const;
/** Default of app setting `ghost.credit.maxBalanceCents`: balance + unpaid top-ups at most €2,500. */
export const GHOST_CREDIT_MAX_BALANCE_CENTS = 250_000;

/** A top-up amount the rules allow: whole euros within [min, max]. */
export const ghostTopupAmountOk = (
  cents: number,
  min: number = GHOST_CREDIT_MIN_TOPUP_CENTS,
  max: number = GHOST_CREDIT_MAX_TOPUP_CENTS,
) => Number.isInteger(cents) && cents % 100 === 0 && cents >= min && cents <= max;

export type GhostCreditKind = 'topup' | 'spend' | 'refund' | 'adjust' | 'expire_none';

/** One ledger row as the FIFO needs it (`at` orders rows; ties by id). */
export interface GhostCreditEntryRef {
  id: number;
  kind: GhostCreditKind;
  /** EUR cents: + in (topup, adjust +), − out (spend, refund, adjust −). */
  amountCents: number;
  /** refund: the top-up it pays back. */
  topupId: number | null;
  at: string;
}

export interface GhostCreditSource {
  id: number;
  kind: 'topup' | 'adjust';
  at: string;
  amountCents: number;
  refundedCents: number;
  /** What is left of this source after FIFO spending. The unspent parts add up to the balance. */
  unspentCents: number;
}

/**
 * FIFO accounting of credit (the same rule as `private.ghost_credit_sources` in SQL, which is
 * authoritative for refunds): a refund pays back its own top-up; spends and negative adjusts use
 * the oldest source (top-up or positive adjust) first.
 */
export function ghostCreditFifo(entries: readonly GhostCreditEntryRef[]): GhostCreditSource[] {
  let consumed = 0;
  const refunded = new Map<number, number>();
  for (const e of entries) {
    if (e.kind === 'spend' || (e.kind === 'adjust' && e.amountCents < 0)) consumed -= e.amountCents;
    if (e.kind === 'refund' && e.topupId !== null)
      refunded.set(e.topupId, (refunded.get(e.topupId) ?? 0) - e.amountCents);
  }
  return entries
    .filter((e) => e.kind === 'topup' || (e.kind === 'adjust' && e.amountCents > 0))
    .sort((a, b) => (a.at === b.at ? a.id - b.id : a.at < b.at ? -1 : 1))
    .map((e) => {
      const back = refunded.get(e.id) ?? 0;
      const left = Math.max(e.amountCents - back, 0);
      const take = Math.min(left, consumed);
      consumed -= take;
      return {
        id: e.id,
        kind: e.kind as 'topup' | 'adjust',
        at: e.at,
        amountCents: e.amountCents,
        refundedCents: back,
        unspentCents: left - take,
      };
    });
}
/** WebAuthn relying party (the Android app proves the link via /.well-known/assetlinks.json). */
export const GHOST_RP_ID = 'ghostbee.io';

/** Handles nobody may take (staff look-alikes, system words). Also enforced in the database. */
export const GHOST_RESERVED_HANDLES = [
  'admin',
  'administrator',
  'api',
  'billing',
  'bot',
  'dev',
  'ghost',
  'ghost-bee',
  'ghost_bee',
  'ghostbee',
  'grapheneos',
  'graphene',
  'help',
  'info',
  'mod',
  'moderator',
  'null',
  'official',
  'owner',
  'payments',
  'privacy',
  'roambee',
  'roambee-ghost',
  'roambee_ghost',
  'root',
  'security',
  'staff',
  'support',
  'sysadmin',
  'system',
  'team',
  'test',
  'undefined',
] as const;

export const GHOST_HANDLE_RE = /^[a-z0-9_-]{3,24}$/;

export const isReservedGhostHandle = (h: string) =>
  (GHOST_RESERVED_HANDLES as readonly string[]).includes(h.toLowerCase());

/** NFKD, lower case, single spaces: the exact text the phrase proof hashes. */
export function normaliseGhostPhrase(phrase: string): string {
  return phrase.normalize('NFKD').toLowerCase().trim().split(/\s+/u).filter(Boolean).join(' ');
}

const hexOf = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** Reference implementation of the phrase proof v2 (WebCrypto): bound to the handle. */
export async function ghostPhraseProof(handle: string, phrase: string): Promise<string> {
  const bytes = new TextEncoder().encode(
    `${GHOST_PHRASE_DOMAIN}${handle.trim().toLowerCase()}\n${normaliseGhostPhrase(phrase)}`,
  );
  return hexOf(await crypto.subtle.digest('SHA-256', bytes));
}

/** Reference solver of a Ghost proof-of-work challenge (WebCrypto; real clients use a sync hash). */
export async function solveGhostPow(
  c: Pick<GhostPowChallenge, 'algorithm' | 'challenge' | 'maxnumber' | 'salt' | 'signature'>,
): Promise<GhostPow | null> {
  const enc = new TextEncoder();
  for (let n = 0; n <= c.maxnumber; n++) {
    const h = hexOf(await crypto.subtle.digest('SHA-256', enc.encode(c.salt + String(n))));
    if (h === c.challenge)
      return {
        algorithm: c.algorithm,
        challenge: c.challenge,
        number: n,
        salt: c.salt,
        signature: c.signature,
      };
  }
  return null;
}

/* ------------------------------------------------------------------ primitives */

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'hex64');

export const GhostHandle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(GHOST_HANDLE_RE, '3–24 characters: a–z, 0–9, _ and -');
export type GhostHandle = z.infer<typeof GhostHandle>;

/** `hex(SHA-256("roambee-ghost-v2" ‖ handle ‖ "\n" ‖ normalised phrase))`: never the phrase. */
export const GhostPhraseProof = Hex64;

export const GhostPowChallenge = z.object({
  algorithm: z.literal('SHA-256'),
  /** hex SHA-256(salt + number) of the secret number. */
  challenge: Hex64,
  /** The number is in [0, maxnumber]. */
  maxnumber: z.number().int().positive(),
  /** Random hex + `?expires=<unix seconds>&action=…` (+ `&acct=…`); hash it exactly as given. */
  salt: z.string().max(200),
  /** hex HMAC-SHA256(server secret, challenge). */
  signature: Hex64,
  expiresAt: Timestamp,
  /** What the solution is good for (once): signup, phrase sign-in or checkout (one account). */
  action: z.enum(['signup', 'signin', 'checkout']),
});
export type GhostPowChallenge = z.infer<typeof GhostPowChallenge>;

/** `GET /ghost/pow?action=…`: the public actions (checkout has its own signed-in route). */
export const GhostPowQuery = z.object({ action: z.enum(['signup', 'signin']) });
export type GhostPowQuery = z.infer<typeof GhostPowQuery>;

export const GhostPow = z.object({
  algorithm: z.literal('SHA-256'),
  challenge: Hex64,
  number: z.number().int().min(0).max(100_000_000),
  salt: z.string().max(200),
  signature: Hex64,
});
export type GhostPow = z.infer<typeof GhostPow>;

/* ------------------------------------------------------------------ account + sessions */

export const GhostSignupRequest = z.object({
  handle: GhostHandle,
  phraseProof: GhostPhraseProof,
  pow: GhostPow,
});
export type GhostSignupRequest = z.infer<typeof GhostSignupRequest>;

export const GhostPhraseSigninRequest = z.object({
  handle: GhostHandle,
  phraseProof: GhostPhraseProof,
  pow: GhostPow,
});
export type GhostPhraseSigninRequest = z.infer<typeof GhostPhraseSigninRequest>;

export const GhostSignInMethod = z.enum(['signup', 'phrase', 'passkey']);
export type GhostSignInMethod = z.infer<typeof GhostSignInMethod>;

export const GhostPasskey = z.object({
  id: Uuid,
  /** Day only (we keep no exact times). */
  createdOn: DateOnly,
  lastUsedOn: DateOnly.nullable(),
  transports: z.array(z.string()),
  /** Synced passkey (password manager) vs device-bound key. */
  backedUp: z.boolean(),
});
export type GhostPasskey = z.infer<typeof GhostPasskey>;

export const GhostAccount = z.object({
  handle: z.string(),
  createdOn: DateOnly,
});
export type GhostAccount = z.infer<typeof GhostAccount>;

/** Signup / sign-in result. Store `token` in the app's private storage only. */
export const GhostSessionToken = z.object({
  /** `ghost_<43 base64url chars>`: send as `Authorization: Bearer <token>`. */
  token: z.string().startsWith(GHOST_TOKEN_PREFIX),
  expiresAt: Timestamp,
  account: GhostAccount,
});
export type GhostSessionToken = z.infer<typeof GhostSessionToken>;

export const GhostSessionInfo = z.object({
  account: GhostAccount,
  session: z.object({
    method: GhostSignInMethod,
    createdAt: Timestamp,
    expiresAt: Timestamp,
    /** Signed in within GHOST_RECENT_SIGNIN_MINUTES (passkey add / account delete allowed). */
    recent: z.boolean(),
  }),
  /** Other live sessions of the account (count only). */
  otherSessions: z.number().int().nonnegative(),
  passkeys: z.array(GhostPasskey),
});
export type GhostSessionInfo = z.infer<typeof GhostSessionInfo>;

export const GhostOk = z.object({ ok: z.literal(true) });
export const GhostRevoked = z.object({ revoked: z.number().int().nonnegative() });

export const GhostPhraseRotateRequest = z.object({
  currentPhraseProof: GhostPhraseProof,
  newPhraseProof: GhostPhraseProof,
});
export type GhostPhraseRotateRequest = z.infer<typeof GhostPhraseRotateRequest>;

export const GhostPhraseRotateResponse = z.object({
  ok: z.literal(true),
  /** Every other session is signed out after a rotation. */
  revokedSessions: z.number().int().nonnegative(),
  /** Every passkey is removed too (the app asks the user to add theirs again). */
  removedPasskeys: z.number().int().nonnegative(),
});

/* ------------------------------------------------------------------ passkeys (WebAuthn) */

const CredDescriptor = z.object({
  type: z.literal('public-key'),
  id: z.string(),
  transports: z.array(z.string()).optional(),
});

/** `PublicKeyCredentialCreationOptions` (base64url binary fields). */
export const GhostPasskeyCreationOptions = z.object({
  challengeId: Uuid,
  publicKey: z.object({
    challenge: z.string(),
    rp: z.object({ id: z.string(), name: z.string() }),
    /** user.id = 16 random bytes per account (not the account id); name = the handle. */
    user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
    pubKeyCredParams: z.array(z.object({ type: z.literal('public-key'), alg: z.number().int() })),
    timeout: z.number().int(),
    attestation: z.literal('none'),
    authenticatorSelection: z.object({
      residentKey: z.literal('required'),
      requireResidentKey: z.literal(true),
      userVerification: z.literal('preferred'),
    }),
    excludeCredentials: z.array(CredDescriptor),
  }),
});
export type GhostPasskeyCreationOptions = z.infer<typeof GhostPasskeyCreationOptions>;

/** `PublicKeyCredentialRequestOptions`: discoverable credentials only (no handle asked). */
export const GhostPasskeyRequestOptions = z.object({
  challengeId: Uuid,
  publicKey: z.object({
    challenge: z.string(),
    rpId: z.string(),
    timeout: z.number().int(),
    userVerification: z.literal('preferred'),
    allowCredentials: z.array(CredDescriptor).max(0),
  }),
});
export type GhostPasskeyRequestOptions = z.infer<typeof GhostPasskeyRequestOptions>;

export const GhostPasskeyRegisterRequest = z.object({
  challengeId: Uuid,
  credential: PasskeyAttestation,
});
export type GhostPasskeyRegisterRequest = z.infer<typeof GhostPasskeyRegisterRequest>;

export const GhostPasskeySigninRequest = z.object({
  challengeId: Uuid,
  credential: PasskeyAssertion,
});
export type GhostPasskeySigninRequest = z.infer<typeof GhostPasskeySigninRequest>;

export const GhostPasskeyIdParams = z.object({ id: Uuid });

/* ------------------------------------------------------------------ credit limits */

export const GhostCreditLimits = z.object({
  /** Smallest top-up (EUR cents); top-ups are whole euros. */
  minTopupCents: z.number().int().positive(),
  maxTopupCents: z.number().int().positive(),
  /** Suggested amounts for the UI (any whole-euro amount in range is accepted). */
  presetsCents: z.array(z.number().int().positive()),
  /** @deprecated Alias of presetsCents for one release. */
  topupAmountsCents: z.array(z.number().int().positive()),
  /** Balance + unpaid top-ups at most this. */
  maxBalanceCents: z.number().int().positive(),
  refundWindowDays: z.number().int().positive(),
  /** Credit never expires. */
  expires: z.literal(false),
});
export type GhostCreditLimits = z.infer<typeof GhostCreditLimits>;

/* ------------------------------------------------------------------ plans + checkout */

export const GhostPlan = z.object({
  id: Uuid,
  /** A data plan (a fixed amount for `days`). Nonstop daily plans are in `GhostDestination.nonstop`. */
  kind: z.literal('data'),
  dataMb: z.number().int().positive(),
  days: z.number().int().positive(),
  /** Minor units, same price list as roambee.io (no tiers, promos or gifts). */
  prices: z.object({ EUR: z.number().int().nonnegative(), USD: z.number().int().nonnegative() }),
});
export type GhostPlan = z.infer<typeof GhostPlan>;

const EurUsd = z.object({
  EUR: z.number().int().nonnegative(),
  USD: z.number().int().nonnegative(),
});

/**
 * One Nonstop length (ADR 0133): `dailyMb` a day at full speed for `days`, then up to
 * `throttleKbps`. Priced exactly like roambee.io Nonstop (the admin price list; no tiers, no
 * Black Friday or promos, no auto-extend discount).
 */
export const GhostNonstopPlan = z.object({
  id: Uuid,
  kind: z.literal('daily'),
  days: z.number().int().positive(),
  dailyMb: z.number().int().positive(),
  throttleKbps: z.number().int().positive(),
  /** Full-speed total (dailyMb × days). */
  dataMb: z.number().int().positive(),
  prices: EurUsd,
  /** Price per day (prices ÷ days, rounded to the cent) for "€x.xx a day". */
  perDayPrices: EurUsd,
});
export type GhostNonstopPlan = z.infer<typeof GhostNonstopPlan>;

export const GhostNonstop = z.object({
  kind: z.literal('daily'),
  dailyMb: z.number().int().positive(),
  throttleKbps: z.number().int().positive(),
  minDays: z.number().int().positive(),
  maxDays: z.number().int().positive(),
  /** English fair-use line ("2 GB a day at full speed, then up to 1 Mbps …"). */
  fairUse: z.string(),
  /** One per offered length (checkout: `{ planId, days }`). */
  plans: z.array(GhostNonstopPlan).min(1),
});
export type GhostNonstop = z.infer<typeof GhostNonstop>;

export const GhostDestination = z.object({
  id: z.string(),
  /** English name (the app localises from the id). */
  name: z.string(),
  kind: z.enum(['country', 'region']),
  /** Data plans (may be empty when the destination sells Nonstop only). */
  plans: z.array(GhostPlan),
  /** Nonstop daily plans, or null when Nonstop is not on sale there. */
  nonstop: GhostNonstop.nullable(),
});
export type GhostDestination = z.infer<typeof GhostDestination>;

/**
 * Display order for the app and the site: `global` first, then `regions` (Europe, Balkans, Asia,
 * Southeast Asia, North America, …), then `nonstop` (destinations selling Nonstop, same order),
 * then `countries` (by English name here; clients sort by the localised name). Ids refer to
 * `destinations`; a destination can appear in `nonstop` and in its own group.
 */
export const GhostFeaturedGroup = z.object({
  key: z.enum(['global', 'regions', 'nonstop', 'countries']),
  destinationIds: z.array(z.string()),
});
export const GhostFeatured = z.object({ groups: z.array(GhostFeaturedGroup) });
export type GhostFeatured = z.infer<typeof GhostFeatured>;

export const GhostPlansResponse = z.object({
  version: z.string(),
  /** Orders are quoted in EUR; USD is shown for orientation. */
  chargeCurrency: z.literal('EUR'),
  /** The plain list (catalog order). */
  destinations: z.array(GhostDestination),
  featured: GhostFeatured,
  assets: z.array(CryptoAsset),
  markupPct: z.number(),
  quoteMinutes: z.number().int().positive(),
  /** Prepaid credit: top-up range (whole euros), presets for the UI and the balance limit. */
  credit: GhostCreditLimits.omit({ refundWindowDays: true, expires: true }),
});
export type GhostPlansResponse = z.infer<typeof GhostPlansResponse>;

/** How a Ghost order is paid: a crypto invoice, or instantly from prepaid credit. */
export const GhostPayWith = z.enum(['crypto', 'credit']);
export type GhostPayWith = z.infer<typeof GhostPayWith>;

export const GhostCheckoutRequest = z.object({
  destinationId: z.string().min(2).max(40),
  planId: Uuid,
  /**
   * Nonstop: the number of days (required for a daily plan; picks that length of the same
   * destination and daily quota). Not allowed for a data plan.
   */
  days: z.number().int().min(1).max(90).optional(),
  /** Default crypto. `credit`: paid at once from the balance (409 insufficient_credit if short). */
  payWith: GhostPayWith.default('crypto'),
  /** Required with payWith crypto. */
  asset: CryptoAssetId.optional(),
  pow: GhostPow,
});
export type GhostCheckoutRequest = z.infer<typeof GhostCheckoutRequest>;

/** What the customer sees for one order. */
export const GhostOrderState = z.enum([
  'awaiting_payment',
  'confirming',
  /** Paid; the eSIM is being prepared. */
  'paid',
  'fulfilled',
  /** Received but short; support resolves (top up or refund). */
  'underpaid',
  /** Paid but on hold for a staff review (e.g. sanctions screening). */
  'held',
  'expired',
  'canceled',
  'refunded',
  'failed',
]);
export type GhostOrderState = z.infer<typeof GhostOrderState>;

/**
 * eSIM state from what the provider adapter reports (status, first network attach, usage sync,
 * expiry), never from the device: `ready` issued, not installed · `installed` profile downloaded ·
 * `active` first connection seen or data in use · `depleted` data used up · `expired` validity
 * over (also a suspended profile). The app turns its accent green on `active`.
 */
export const GhostEsimState = z.enum(['ready', 'installed', 'active', 'depleted', 'expired']);
export type GhostEsimState = z.infer<typeof GhostEsimState>;

export const GhostEsim = z.object({
  state: GhostEsimState,
  /** When the provider-side state last changed (best known time: attach, sync, expiry…). */
  stateUpdatedAt: Timestamp.nullable(),
  /** `LPA:1$<SM-DP+>$<matching id>`: show with Copy and "Open eSIM settings". */
  activationCode: z.string().nullable(),
  smdpAddress: z.string().nullable(),
  matchingId: z.string().nullable(),
  confirmationCode: z.string().nullable(),
  iccid: z.string().nullable(),
  status: z.string(),
  dataTotalMb: z.number().int(),
  dataUsedMb: z.number().int(),
  dataLeftMb: z.number().int(),
  validityDays: z.number().int(),
  activatedAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  /** When usage was last read from the supplier (figures lag a few hours). */
  usageAt: Timestamp.nullable(),
});
export type GhostEsim = z.infer<typeof GhostEsim>;

/** An eSIM order, or a credit top-up (no eSIM: the paid amount becomes credit). */
export const GhostOrderType = z.enum(['esim', 'credit_topup']);
export type GhostOrderType = z.infer<typeof GhostOrderType>;

export const GhostOrderSummary = z.object({
  id: Uuid,
  number: z.string(),
  type: GhostOrderType,
  state: GhostOrderState,
  createdAt: Timestamp,
  /** A credit top-up shows `{ id: 'ghost-credit', name: 'GhostBee credit' }`. */
  destination: z.object({ id: z.string(), name: z.string() }),
  plan: z.object({
    /** Nonstop: the full-speed total (dailyMb × days). Credit top-up: 0. */
    dataMb: z.number().int(),
    days: z.number().int(),
    kind: z.enum(['data', 'daily']),
    dailyMb: z.number().int().nullable(),
    throttleKbps: z.number().int().nullable(),
  }),
  totalCents: z.number().int(),
  currency: z.literal('EUR'),
  payWith: GhostPayWith,
  asset: CryptoAssetId.nullable(),
  /** Fulfilled data-plan eSIM orders: auto-renew from credit on / off (else null). */
  autoRenew: z.object({ on: z.boolean() }).nullable(),
  /** Fulfilled Nonstop orders: auto-extend from credit on / off (else null). */
  autoExtend: z.object({ on: z.boolean() }).nullable(),
});
export type GhostOrderSummary = z.infer<typeof GhostOrderSummary>;

export const GhostAutoExtendPause = z.enum([
  /** Not enough credit when the plan was about to end: top up, then turn it on again. */
  'insufficient_credit',
  /** The Nonstop length is no longer sold. */
  'plan_unavailable',
  /** The supplier cannot add days to this eSIM. */
  'topup_not_supported',
  /** The eSIM is not active any more. */
  'esim_not_eligible',
]);
export type GhostAutoExtendPause = z.infer<typeof GhostAutoExtendPause>;

/**
 * Nonstop auto-extend from credit (opt-in, OFF by default): about 6 h before the plan ends, `days`
 * more are bought from credit (never crypto). Present on a fulfilled Nonstop order.
 */
export const GhostAutoExtend = z.object({
  on: z.boolean(),
  days: z.number().int().positive().nullable(),
  /** Lengths that can be chosen (the destination's Nonstop plans). */
  allowedDays: z.array(z.number().int().positive()),
  /** EUR cents one extension of `days` costs now (null when off / not sold). */
  priceCents: z.number().int().nullable(),
  /** Why it stopped (it stays off until turned on again). */
  paused: GhostAutoExtendPause.nullable(),
  pausedAt: Timestamp.nullable(),
  lastExtendedAt: Timestamp.nullable(),
  /** When the current plan ends (the extension runs about 6 h before). */
  endsAt: Timestamp.nullable(),
});
export type GhostAutoExtend = z.infer<typeof GhostAutoExtend>;

export const GhostAutoRenewMode = z.enum(['either', 'data', 'expiry']);
export type GhostAutoRenewMode = z.infer<typeof GhostAutoRenewMode>;

export const GhostAutoRenewPause = z.enum([
  /** Not enough credit when it was due: resumes by itself once a top-up is credited. */
  'insufficient_credit',
  /** The plan is no longer sold (or has no price): choose a new plan. */
  'plan_unavailable',
  /** Safety cap: 3 renewals in 30 days; turn it on again to confirm. */
  'cap_reached',
  /** The eSIM can no longer be renewed. */
  'esim_not_eligible',
]);
export type GhostAutoRenewPause = z.infer<typeof GhostAutoRenewPause>;

/** At most this many automatic renewals per eSIM in GHOST_AUTO_RENEW_CAP_DAYS without re-confirming. */
export const GHOST_AUTO_RENEW_CAP = 3;
export const GHOST_AUTO_RENEW_CAP_DAYS = 30;

/**
 * Auto-renew from credit of a data plan (opt-in, OFF by default): the same plan again at today's
 * list price, paid from credit, as a top-up of the same eSIM when it supports one, else a new
 * eSIM. `mode`: `data` when the data is used up, `expiry` shortly before validity ends (15 min,
 * as on roambee.io), `either` whichever comes first. Present on fulfilled data-plan eSIM orders.
 */
export const GhostAutoRenew = z.object({
  on: z.boolean(),
  mode: GhostAutoRenewMode,
  /** EUR cents the next renewal costs at today's price (null when the plan is not sold). */
  priceCents: z.number().int().nullable(),
  paused: GhostAutoRenewPause.nullable(),
  pausedAt: Timestamp.nullable(),
  lastRenewedAt: Timestamp.nullable(),
  /** When the expiry trigger fires (modes expiry / either); data mode fires on use. */
  nextCheck: Timestamp.nullable(),
  /** Renewals in the current 30-day window and the cap. */
  renewals: z.object({
    count: z.number().int().nonnegative(),
    max: z.number().int().positive(),
    windowDays: z.number().int().positive(),
  }),
});
export type GhostAutoRenew = z.infer<typeof GhostAutoRenew>;

/** `PATCH /ghost/orders/:id/auto-renew`. Turning it on needs a recent sign-in. */
export const GhostAutoRenewRequest = z.object({
  on: z.boolean(),
  mode: GhostAutoRenewMode.optional(),
});
export type GhostAutoRenewRequest = z.infer<typeof GhostAutoRenewRequest>;

export const GhostOrder = GhostOrderSummary.extend({
  invoice: CryptoInvoice.nullable(),
  esim: GhostEsim.nullable(),
  refund: z
    .object({
      /** Address the customer gave for a refund (same asset and network as the payment). */
      address: z.string().nullable(),
      refundedAt: Timestamp.nullable(),
    })
    .nullable(),
  /** Credit top-up: the amount credited once the invoice is paid. */
  credit: z.object({ amountCents: z.number().int().positive(), credited: z.boolean() }).nullable(),
  autoExtend: GhostAutoExtend.nullable(),
  autoRenew: GhostAutoRenew.nullable(),
  /**
   * An automatic renewal order: of which order, and how it was delivered (`new_esim`: a new
   * eSIM to install; `same_esim`: data and days added to the eSIM already installed).
   */
  renewal: z
    .object({ ofOrderNumber: z.string(), delivery: z.enum(['same_esim', 'new_esim']) })
    .nullable(),
});
export type GhostOrder = z.infer<typeof GhostOrder>;

/* ------------------------------------------------------------------ events */

export const GhostEventKind = z.enum([
  'payment_confirmed',
  'esim_ready',
  'esim_active',
  'data_80',
  'data_depleted',
  'expires_24h',
  'renewed',
  'extended',
  'renew_paused',
  'topup_credited',
  'credit_refund_done',
]);
export type GhostEventKind = z.infer<typeof GhostEventKind>;

export const GhostEvent = z.object({
  /** Opaque id (also a valid `since` cursor). */
  id: z.string(),
  at: Timestamp,
  kind: GhostEventKind,
  orderNumber: z.string().nullable(),
  amountCents: z.number().int().nullable(),
});
export type GhostEvent = z.infer<typeof GhostEvent>;

export const GhostEventsQuery = z.object({ since: z.string().max(64).optional() });
export type GhostEventsQuery = z.infer<typeof GhostEventsQuery>;

/**
 * `GET /ghost/events?since=<cursor>`: events after the cursor, oldest first (without `since`: the
 * newest 50). Keep `cursor` and send it next time; `more` = call again. Events are kept 30 days.
 */
export const GhostEventsResponse = z.object({
  items: z.array(GhostEvent),
  cursor: z.string(),
  more: z.boolean(),
});
export type GhostEventsResponse = z.infer<typeof GhostEventsResponse>;

/** `PATCH /ghost/orders/:id/auto-extend`. Turning it on needs a recent sign-in and `days`. */
export const GhostAutoExtendRequest = z.object({
  on: z.boolean(),
  days: z.number().int().min(1).max(90).optional(),
});
export type GhostAutoExtendRequest = z.infer<typeof GhostAutoExtendRequest>;

/* ------------------------------------------------------------------ credit */

export const GhostCreditEntry = z.object({
  kind: z.enum(['topup', 'spend', 'refund', 'adjust', 'expire_none']),
  /** EUR cents, + in / − out. */
  amountCents: z.number().int(),
  /** Day only. */
  date: DateOnly,
  orderNumber: z.string().nullable(),
});
export type GhostCreditEntry = z.infer<typeof GhostCreditEntry>;

export const GhostCreditResponse = z.object({
  balanceCents: z.number().int().nonnegative(),
  currency: z.literal('EUR'),
  limits: GhostCreditLimits,
  /** Top-ups waiting for their payment (they count towards the limit). */
  pendingTopups: z.array(
    z.object({
      orderId: Uuid,
      number: z.string(),
      amountCents: z.number().int().positive(),
      state: GhostOrderState,
    }),
  ),
  /** Unused credit that can still be refunded (≤ 14 days after its top-up, FIFO). */
  refundable: z.object({
    cents: z.number().int().nonnegative(),
    topups: z.array(
      z.object({
        number: z.string(),
        refundableCents: z.number().int().positive(),
        until: Timestamp,
      }),
    ),
  }),
  refundRequest: z
    .object({ status: z.enum(['open', 'done', 'declined']), requestedOn: DateOnly })
    .nullable(),
  /** Newest first, at most 50. */
  history: z.array(GhostCreditEntry),
});
export type GhostCreditResponse = z.infer<typeof GhostCreditResponse>;

export const GhostCreditTopupRequest = z.object({
  /**
   * EUR cents, whole euros within the limits (default €25–€2,000); outside → 422 with
   * `details.minTopupCents` / `maxTopupCents`.
   */
  amountCents: z.number().int().positive().max(100_000_000),
  asset: CryptoAssetId,
  /** From `GET /ghost/checkout/pow` (bound to the account). */
  pow: GhostPow,
});
export type GhostCreditTopupRequest = z.infer<typeof GhostCreditTopupRequest>;

export const GhostCreditRefundRequestResponse = z.object({
  request: z.object({
    status: z.enum(['open', 'done', 'declined']),
    requestedOn: DateOnly,
    refundableCents: z.number().int().nonnegative(),
  }),
});
export type GhostCreditRefundRequestResponse = z.infer<typeof GhostCreditRefundRequestResponse>;

/** `DELETE /ghost/me?forfeitCredit=true`: deleting an account with credit forfeits it. */
export const GhostDeleteQuery = z.object({ forfeitCredit: QueryBool.optional() });
export type GhostDeleteQuery = z.infer<typeof GhostDeleteQuery>;

export const GhostOrdersResponse = z.object({ items: z.array(GhostOrderSummary) });

/**
 * `GET /ghost/status`: the account's "primary" eSIM for the app header (active first, then the
 * newest installed / ready one, then the most recent depleted / expired one), or null.
 */
export const GhostStatusResponse = z.object({
  esim: z
    .object({
      orderId: Uuid,
      orderNumber: z.string(),
      state: GhostEsimState,
      stateUpdatedAt: Timestamp.nullable(),
      destination: z.object({ id: z.string(), name: z.string() }),
      planKind: z.enum(['data', 'daily']),
      /** English label, e.g. "Spain · 5 GB · 30 days" or "Spain · Nonstop 2 GB a day · 7 days". */
      planLabel: z.string(),
      dataTotalMb: z.number().int(),
      dataUsedMb: z.number().int(),
      dataLeftMb: z.number().int(),
      /** Nonstop: the daily full-speed quota (null for data plans). */
      dailyMb: z.number().int().nullable(),
      expiresAt: Timestamp.nullable(),
      usageAt: Timestamp.nullable(),
    })
    .nullable(),
});
export type GhostStatusResponse = z.infer<typeof GhostStatusResponse>;
export const GhostOrderIdParams = z.object({ id: Uuid });

export const GhostRefundAddressRequest = z.object({
  address: z.string().trim().min(20).max(120),
});
export type GhostRefundAddressRequest = z.infer<typeof GhostRefundAddressRequest>;
