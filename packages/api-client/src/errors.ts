import type { ErrorCode } from '@ghostbee/shared';

/** Client-side failure kinds that never come from the server. */
export type ClientErrorCode =
  | 'network_error'
  | 'timeout'
  | 'aborted'
  | 'invalid_response'
  | `http_${number}`;

export interface ApiErrorInit {
  status: number;
  code: ErrorCode | ClientErrorCode | (string & {});
  message: string;
  details?: Record<string, unknown>;
  requestId?: string;
  retryAfter?: number;
  cause?: unknown;
}

/** Thrown for every non-2xx response and for transport failures (status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorInit['code'];
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
  /** Seconds, from Retry-After (429 / 503). */
  readonly retryAfter?: number;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
    this.retryAfter = init.retryAfter;
  }

  /** Field errors of a `validation_failed` response: `{ "body.email": ["Invalid email"] }`. */
  get fieldErrors(): Record<string, string[]> {
    return this.code === 'validation_failed'
      ? ((this.details ?? {}) as Record<string, string[]>)
      : {};
  }

  /** Transport-level failure worth retrying (network down, timeout, 502/503/504, 429). */
  get retryable(): boolean {
    return this.status === 0
      ? this.code !== 'aborted'
      : this.status === 429 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}
