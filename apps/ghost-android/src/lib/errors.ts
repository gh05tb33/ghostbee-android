/**
 * API errors → i18n keys. Duck-typed on the ApiError shape of @ghostbee/api-client
 * (`status`, `code`, `details`, `retryAfter`). Never shows server messages verbatim and never
 * logs anything.
 */
export interface ApiErrorLike {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  retryAfter?: number;
}

export function asApiError(e: unknown): ApiErrorLike | null {
  if (!e || typeof e !== 'object') return null;
  const o = e as Record<string, unknown>;
  if (typeof o.status !== 'number' || typeof o.code !== 'string') return null;
  return {
    status: o.status,
    code: o.code,
    details:
      o.details && typeof o.details === 'object'
        ? (o.details as Record<string, unknown>)
        : undefined,
    retryAfter: typeof o.retryAfter === 'number' ? o.retryAfter : undefined,
  };
}

export const reasonOf = (e: unknown): string | undefined => {
  const r = asApiError(e)?.details?.reason;
  return typeof r === 'string' ? r : undefined;
};

export const isUnauthorized = (e: unknown) => asApiError(e)?.status === 401;
export const isReauthRequired = (e: unknown) =>
  isUnauthorized(e) && reasonOf(e) === 'reauth_required';

/**
 * The API is holding back new Ghost orders for a while (too many unpaid Ghost orders open across
 * all accounts). Calm "try again later" copy, no auto-retry.
 */
export function isBusy(e: unknown): boolean {
  const a = asApiError(e);
  if (!a) return false;
  const r = reasonOf(e);
  // The API answers `maintenance` + reason `ghost_busy` (Retry-After 300) when the Ghost-wide cap
  // of unpaid orders is reached; a plain maintenance has no such reason.
  if (r !== undefined && /busy/i.test(r)) return true;
  if (a.code === 'maintenance' || a.code === 'feature_disabled') return false;
  return a.status === 503 || /busy/i.test(a.code);
}

/** A generic, calm message key for any failure. */
export function errorKey(e: unknown): string {
  const a = asApiError(e);
  if (!a) return 'errors.generic';
  switch (a.code) {
    case 'network_error':
      return 'errors.network';
    case 'timeout':
      return 'errors.timeout';
    case 'rate_limited':
      return 'errors.rateLimited';
    case 'maintenance':
      return 'errors.maintenance';
    case 'feature_disabled':
      return 'errors.disabled';
    case 'captcha_failed':
      return 'errors.captcha';
    default:
      if (a.status === 429) return 'errors.rateLimited';
      if (a.status === 401) return 'errors.signedOut';
      return 'errors.generic';
  }
}

/** Adding a passkey failed: the API's reasons first (limit, already saved), then the generic. */
export function passkeyErrorKey(e: unknown): string {
  const reason = reasonOf(e);
  if (reason === 'passkey_limit') return 'passkey.limit';
  if (reason === 'passkey_exists') return 'passkey.exists';
  return asApiError(e) ? errorKey(e) : 'passkey.failed';
}

/** Saving a refund address failed (`PUT /ghost/orders/:id/refund-address`). */
export function refundAddressErrorKey(e: unknown): string {
  const reason = reasonOf(e);
  if (reason === 'paid_from_credit') return 'refund.paidFromCredit';
  if (reason === 'refund_locked') return 'refund.locked';
  if (reason === 'already_refunded') return 'refund.alreadyRefunded';
  if (asApiError(e)?.code === 'validation_failed') return 'refund.invalid';
  return errorKey(e);
}
