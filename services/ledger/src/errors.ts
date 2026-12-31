/**
 * Standard error format (Appendix F). Every error says whether the user was charged.
 */
export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'INSUFFICIENT_CREDITS'
  | 'BUDGET_LIMIT_REACHED'
  | 'OVERRUN_APPROVAL_REQUIRED'
  | 'RATE_LIMITED'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'CIRCUIT_OPEN'
  | 'POLICY_BLOCKED'
  | 'CONSENT_REQUIRED'
  | 'RIGHTS_UNVERIFIED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INVALID_STATE_TRANSITION'
  | 'INTERNAL_ERROR';

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  INSUFFICIENT_CREDITS: 402,
  BUDGET_LIMIT_REACHED: 402,
  OVERRUN_APPROVAL_REQUIRED: 409,
  RATE_LIMITED: 429,
  PROVIDER_UNAVAILABLE: 503,
  PROVIDER_TIMEOUT: 504,
  CIRCUIT_OPEN: 503,
  POLICY_BLOCKED: 422,
  CONSENT_REQUIRED: 422,
  RIGHTS_UNVERIFIED: 422,
  IDEMPOTENCY_CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  INTERNAL_ERROR: 500,
};

const RETRYABLE = new Set<ErrorCode>(['RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'PROVIDER_TIMEOUT', 'CIRCUIT_OPEN', 'INTERNAL_ERROR']);

export class AdvarixError extends Error {
  readonly code: ErrorCode;
  readonly charged: boolean;
  readonly retryable: boolean;
  readonly details: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, opts: { charged?: boolean; details?: Record<string, unknown> } = {}) {
    super(message);
    this.name = 'AdvarixError';
    this.code = code;
    this.charged = opts.charged ?? false;
    this.retryable = RETRYABLE.has(code);
    this.details = opts.details ?? {};
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code];
  }

  toBody(correlationId: string) {
    return {
      error: {
        code: this.code,
        message: this.message,
        charged: this.charged,
        retryable: this.retryable,
        correlation_id: correlationId,
        details: this.details,
      },
    };
  }
}

/** Wrap any unknown error so callers always get the standard format, without leaking internals. */
export function toAdvarixError(err: unknown): AdvarixError {
  if (err instanceof AdvarixError) return err;
  return new AdvarixError('INTERNAL_ERROR', 'Something went wrong on our side. You were not charged for this request.');
}
