import { z } from 'zod';

/* ------------------------------------------------------------------ primitives */

export const Uuid = z.uuid();
export const Timestamp = z.iso.datetime({ offset: true });
export const DateOnly = z.iso.date();
/** Boolean query param (`true`/`false`); z.coerce.boolean would turn "false" into true. */
export const QueryBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

/* ------------------------------------------------------------------ errors */

export const ErrorCode = z.enum([
  // generic
  'bad_request',
  'validation_failed',
  'unauthorized',
  'mfa_required',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'maintenance',
  'internal',
  'upstream_unavailable',
  'method_not_allowed',
  'payload_too_large',
  'idempotency_key_required',
  'idempotency_conflict',
  'invalid_signature',
  'captcha_failed',
  // business
  'account_blocked',
  'destination_unavailable',
  /** Partner reviews intake: the destination is not one of ours (country code, slug or id). */
  'unknown_destination',
  'plan_unavailable',
  'promo_invalid',
  'promo_expired',
  'promo_limit_reached',
  'code_taken',
  'insufficient_credit',
  'esim_not_eligible',
  'order_not_paid',
  'order_not_refundable',
  'amount_mismatch',
  'payment_failed',
  'payment_requires_action',
  'budget_exceeded',
  'partner_not_active',
  'payout_below_minimum',
  'payout_already_open',
  'payout_method_missing',
  'self_billing_not_agreed',
  /** Legal name, billing address or tax status (VAT number) missing for the self-billed invoice. */
  'payout_details_missing',
  'terms_not_accepted',
  'invite_invalid',
  'feature_disabled',
  'supplier_out_of_stock',
  'topup_not_supported',
  'price_changed',
  /** Crypto checkout: asset off, price feed stale, below the asset minimum, no address left, or not the web app. */
  'crypto_unavailable',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** HTTP status used for each error code. */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthorized: 401,
  mfa_required: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  maintenance: 503,
  internal: 500,
  upstream_unavailable: 502,
  method_not_allowed: 405,
  payload_too_large: 413,
  idempotency_key_required: 428,
  idempotency_conflict: 409,
  invalid_signature: 400,
  captcha_failed: 422,
  account_blocked: 403,
  destination_unavailable: 409,
  unknown_destination: 422,
  plan_unavailable: 409,
  promo_invalid: 422,
  promo_expired: 422,
  promo_limit_reached: 422,
  code_taken: 409,
  insufficient_credit: 409,
  esim_not_eligible: 409,
  order_not_paid: 409,
  order_not_refundable: 409,
  amount_mismatch: 409,
  payment_failed: 402,
  payment_requires_action: 402,
  budget_exceeded: 409,
  partner_not_active: 403,
  payout_below_minimum: 409,
  payout_already_open: 409,
  payout_method_missing: 409,
  self_billing_not_agreed: 409,
  payout_details_missing: 409,
  terms_not_accepted: 422,
  invite_invalid: 410,
  feature_disabled: 403,
  supplier_out_of_stock: 409,
  topup_not_supported: 409,
  price_changed: 409,
  crypto_unavailable: 409,
};
