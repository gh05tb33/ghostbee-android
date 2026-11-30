import { GhostAutoExtendRequest, GhostAutoRenewRequest, GhostCheckoutRequest, GhostCreditRefundRequestResponse, GhostCreditResponse, GhostCreditTopupRequest, GhostDeleteQuery, GhostEventsQuery, GhostEventsResponse, GhostOk, GhostOrder, GhostOrderIdParams, GhostOrdersResponse, GhostPasskey, GhostPasskeyCreationOptions, GhostPasskeyIdParams, GhostPasskeyRegisterRequest, GhostPasskeyRequestOptions, GhostPasskeySigninRequest, GhostPhraseRotateRequest, GhostPhraseRotateResponse, GhostPhraseSigninRequest, GhostPlansResponse, GhostPowChallenge, GhostPowQuery, GhostRefundAddressRequest, GhostRevoked, GhostSessionInfo, GhostSessionToken, GhostSignupRequest, GhostStatusResponse } from './ghost';
import { route } from './route';

/**
 * GhostBee API (ADR 0135). `auth: 'public'` routes need no session; `auth: 'ghost'` routes
 * need `Authorization: Bearer ghost_<token>` (a Supabase token is refused there, and a Ghost token
 * is anonymous everywhere else). Nothing here stores or logs IP address, user agent or country;
 * rate limits live only in the edge limiter's memory. Served only through ghostbee.io/api
 * (the ghost Worker's proxy); a `N/min/ip` hint on a Ghost route means N a minute per proxy
 * client key (X-Roambee-Ghost-Client, a daily-rotating HMAC of the IP made by the ghost Worker)
 * and N a minute per signed-in account.
 */
export const ghostRoutes = {
  pow: route({
    method: 'GET',
    path: '/ghost/pow',
    auth: 'public',
    summary:
      'A fresh proof-of-work challenge for signup or phrase sign-in (ALTCHA-style, HMAC-signed, ~10 min, difficulty per action). Each solution is accepted once, for its action.',
    query: GhostPowQuery,
    response: GhostPowChallenge,
    rateLimit: '30/min/ip',
  }),
  checkoutPow: route({
    method: 'GET',
    path: '/ghost/checkout/pow',
    auth: 'ghost',
    summary:
      'A proof-of-work challenge for one checkout of this account (bound to the account in the signed salt; cannot be used by another account).',
    response: GhostPowChallenge,
    rateLimit: '20/min/ip',
  }),
  signup: route({
    method: 'POST',
    path: '/ghost/signup',
    auth: 'public',
    summary:
      'Creates a Ghost account from a handle and the phrase proof (never the phrase) with a solved proof-of-work; returns a session token.',
    body: GhostSignupRequest,
    response: GhostSessionToken,
    status: 201,
    rateLimit: '10/min/ip',
    errors: ['conflict', 'captcha_failed'],
  }),
  phraseSignin: route({
    method: 'POST',
    path: '/ghost/signin/phrase',
    auth: 'public',
    summary:
      'Signs in with handle + phrase proof + proof-of-work. One generic `unauthorized` for an unknown handle or a wrong phrase.',
    body: GhostPhraseSigninRequest,
    response: GhostSessionToken,
    rateLimit: '10/min/ip',
    errors: ['captcha_failed'],
  }),
  passkey: {
    registerOptions: route({
      method: 'POST',
      path: '/ghost/passkey/register/options',
      auth: 'ghost',
      summary:
        'WebAuthn creation options (RP ghostbee.io, discoverable, UV preferred). Needs a recent sign-in (≤ 10 min).',
      response: GhostPasskeyCreationOptions,
      rateLimit: '10/min/ip',
    }),
    registerVerify: route({
      method: 'POST',
      path: '/ghost/passkey/register/verify',
      auth: 'ghost',
      summary:
        'Verifies the attestation and stores the passkey (public key, sign count, transports).',
      body: GhostPasskeyRegisterRequest,
      response: GhostPasskey,
      status: 201,
      rateLimit: '10/min/ip',
      errors: ['conflict'],
    }),
    signinOptions: route({
      method: 'POST',
      path: '/ghost/passkey/signin/options',
      auth: 'public',
      summary: 'WebAuthn request options for a discoverable passkey sign-in (no handle needed).',
      response: GhostPasskeyRequestOptions,
      rateLimit: '10/min/ip',
    }),
    signinVerify: route({
      method: 'POST',
      path: '/ghost/passkey/signin/verify',
      auth: 'public',
      summary:
        'Verifies the assertion (challenge single-use, origin, RP ID, signature, counter) and returns a session token.',
      body: GhostPasskeySigninRequest,
      response: GhostSessionToken,
      rateLimit: '20/min/ip',
    }),
    remove: route({
      method: 'DELETE',
      path: '/ghost/passkeys/:id',
      auth: 'ghost',
      summary:
        'Removes one of the account’s passkeys (the phrase always still works). Needs a recent sign-in.',
      params: GhostPasskeyIdParams,
      response: GhostOk,
    }),
  },
  session: route({
    method: 'GET',
    path: '/ghost/session',
    auth: 'ghost',
    summary: 'This session, the account (handle, day created) and its passkeys.',
    response: GhostSessionInfo,
  }),
  signOut: route({
    method: 'DELETE',
    path: '/ghost/session',
    auth: 'ghost',
    summary: 'Ends this session (the token stops working at once).',
    response: GhostOk,
  }),
  signOutAll: route({
    method: 'DELETE',
    path: '/ghost/sessions',
    auth: 'ghost',
    summary: 'Ends every session of the account, this one included.',
    response: GhostRevoked,
  }),
  rotatePhrase: route({
    method: 'POST',
    path: '/ghost/phrase/rotate',
    auth: 'ghost',
    summary:
      'Replaces the recovery phrase (current proof + new proof); every other session is signed out and every passkey removed.',
    body: GhostPhraseRotateRequest,
    response: GhostPhraseRotateResponse,
    rateLimit: '5/min/ip',
    errors: ['conflict'],
  }),
  deleteAccount: route({
    method: 'DELETE',
    path: '/ghost/me',
    auth: 'ghost',
    summary:
      'Deletes the account: handle, phrase key, passkeys and sessions. Orders and the credit ledger stay for accounting (6 years) without a link to the account. Needs a recent sign-in. With credit left: `409 conflict` `reason: credit_balance` (`balanceCents`) unless `forfeitCredit=true` (the balance is forfeited).',
    query: GhostDeleteQuery,
    response: GhostOk,
    rateLimit: '5/min/ip',
    errors: ['conflict'],
  }),
  plans: route({
    method: 'GET',
    path: '/ghost/plans',
    auth: 'public',
    summary:
      'Destinations with data plans and Nonstop daily plans (`nonstop`: per-day price, min/max days, fair use), EUR + USD prices (the roambee.io price list; no regional tiers, promos, gifts or referrals), the `featured` display order (global, regions, Nonstop, countries), the crypto assets on offer and the credit top-up amounts.',
    response: GhostPlansResponse,
    cacheSeconds: 300,
  }),
  checkout: route({
    method: 'POST',
    path: '/ghost/checkout',
    auth: 'ghost',
    summary:
      'Creates a Ghost order (EUR). `payWith: crypto` (default): its crypto invoice (deposit address, TON memo, amount, expiry). `payWith: credit`: paid at once from prepaid credit and fulfilled (`409 insufficient_credit` with `shortCents` when the balance is short). Nonstop: `planId` + `days`. Needs a solved proof-of-work.',
    body: GhostCheckoutRequest,
    response: GhostOrder,
    status: 201,
    rateLimit: '10/min/ip',
    errors: [
      'captcha_failed',
      'conflict',
      'insufficient_credit',
      'crypto_unavailable',
      'plan_unavailable',
      'destination_unavailable',
      'feature_disabled',
    ],
  }),
  status: route({
    method: 'GET',
    path: '/ghost/status',
    auth: 'ghost',
    summary:
      'The primary eSIM for the app header: provider-derived state (ready / installed / active / depleted / expired), data left and the plan label, or null. Never device data.',
    response: GhostStatusResponse,
  }),
  orders: route({
    method: 'GET',
    path: '/ghost/orders',
    auth: 'ghost',
    summary: 'The account’s orders, newest first.',
    response: GhostOrdersResponse,
  }),
  order: route({
    method: 'GET',
    path: '/ghost/orders/:id',
    auth: 'ghost',
    summary:
      'One order: payment status (checks the chain at most every 15 s), and once fulfilled the activation code, ICCID and usage.',
    params: GhostOrderIdParams,
    response: GhostOrder,
    rateLimit: '30/min/ip',
  }),
  refundAddress: route({
    method: 'POST',
    path: '/ghost/orders/:id/refund-address',
    auth: 'ghost',
    summary:
      'Gives the address a refund should go to (same asset and network as the payment). Needs a recent sign-in; locked once staff recorded the refund. Staff pay refunds by hand.',
    params: GhostOrderIdParams,
    body: GhostRefundAddressRequest,
    response: GhostOrder,
    rateLimit: '5/min/ip',
    errors: ['conflict'],
  }),
  autoExtend: route({
    method: 'PATCH',
    path: '/ghost/orders/:id/auto-extend',
    auth: 'ghost',
    summary:
      'Nonstop auto-extend from credit (opt-in, off by default): `{ on: true, days }` (needs a recent sign-in) adds `days` from credit about 6 h before the plan ends; `{ on: false }` turns it off (no recent sign-in needed). Short credit pauses it; crypto is never charged automatically.',
    params: GhostOrderIdParams,
    body: GhostAutoExtendRequest,
    response: GhostOrder,
    rateLimit: '10/min/ip',
    errors: ['conflict', 'plan_unavailable', 'topup_not_supported'],
  }),
  autoRenew: route({
    method: 'PATCH',
    path: '/ghost/orders/:id/auto-renew',
    auth: 'ghost',
    summary:
      'Auto-renew from credit for a data plan (opt-in, off by default): `{ on: true, mode? }` (either / data / expiry; needs a recent sign-in) buys the same plan again from credit when due, as a top-up of the same eSIM when it supports one, else a new eSIM; `{ on: false }` turns it off. Short credit pauses it; at most 3 renewals in 30 days until turned on again; crypto is never charged automatically.',
    params: GhostOrderIdParams,
    body: GhostAutoRenewRequest,
    response: GhostOrder,
    rateLimit: '10/min/ip',
    errors: ['conflict'],
  }),
  events: route({
    method: 'GET',
    path: '/ghost/events',
    auth: 'ghost',
    summary:
      'Account events for local notifications (payment confirmed, eSIM ready / active, 80 % / used up, expires in 24 h, renewed, extended, renewal paused, top-up credited, credit refunded), oldest first after `since` (opaque cursor). Kept 30 days; no IP or device data.',
    query: GhostEventsQuery,
    response: GhostEventsResponse,
  }),
  credit: {
    get: route({
      method: 'GET',
      path: '/ghost/credit',
      auth: 'ghost',
      summary:
        'Prepaid credit (EUR): balance, limits (top-up amounts, max balance, refund window), unpaid top-ups, refundable unused credit, the refund request and the last 50 entries (day, kind, amount, order number). Credit never expires.',
      response: GhostCreditResponse,
    }),
    topup: route({
      method: 'POST',
      path: '/ghost/credit/topup',
      auth: 'ghost',
      summary:
        'Tops up credit with crypto: a "credit top-up" order (channel ghost) and its invoice on the same rails, assets, sanctions screening and open-order caps as a checkout; credited when paid (not when held). `409 conflict` `reason: credit_limit` when balance + unpaid top-ups would pass the maximum. Needs a solved checkout proof-of-work.',
      body: GhostCreditTopupRequest,
      response: GhostOrder,
      status: 201,
      rateLimit: '10/min/ip',
      errors: ['captcha_failed', 'conflict', 'crypto_unavailable', 'feature_disabled'],
    }),
    refundRequest: route({
      method: 'POST',
      path: '/ghost/credit/refund-request',
      auth: 'ghost',
      summary:
        'Asks staff to refund unused credit (only credit topped up in the last 14 days, FIFO; paid by hand to the address the top-up came from). Needs a recent sign-in. One open request at a time.',
      response: GhostCreditRefundRequestResponse,
      status: 201,
      rateLimit: '5/min/ip',
      errors: ['conflict'],
    }),
  },
} as const;
