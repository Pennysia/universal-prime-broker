/**
 * The one closed error catalogue, shared by the server and the web. Provider, RPC and
 * CoinGecko text never reaches a client: only a code, a short message and a typed detail.
 */

export const ERRORS = {
  bad_request: { status: 400, retryable: false },
  not_found: { status: 404, retryable: false },
  method_not_allowed: { status: 405, retryable: false },
  cross_site: { status: 403, retryable: false },
  unauthorized: { status: 401, retryable: false },
  rate_limited: { status: 429, retryable: true },
  deadline_exceeded: { status: 504, retryable: true },
  /** Every provider failed or none has a route. */
  no_offers: { status: 422, retryable: true },
  quote_expired: { status: 409, retryable: true },
  /** The rebuilt provider minimum is below the reviewed floor. */
  offer_unavailable: { status: 409, retryable: true },
  /** Grammar, allowlist or value rules refused the transaction. */
  policy_refused: { status: 422, retryable: false },
  /** The simulation says it would fail, or its effects were refused. */
  simulation_failed: { status: 422, retryable: false },
  /** RPC down, fee missing or timeout: nothing is assumed. */
  simulation_unavailable: { status: 503, retryable: true },
  signature_invalid: { status: 400, retryable: false },
  /** The wallet changed the bytes it was asked to sign. */
  message_mismatch: { status: 400, retryable: false },
  order_state: { status: 409, retryable: false },
  order_expired: { status: 410, retryable: false },
  upstream_unavailable: { status: 502, retryable: true },
  /** CoinGecko or RPC budget spent for now. */
  budget_exhausted: { status: 503, retryable: true },
  /** CoinGecko key rejected or plan mismatch. */
  plan_error: { status: 503, retryable: false },
  /** Fail-closed configuration, or the plan is not resolved yet. */
  unavailable: { status: 503, retryable: true },
  internal: { status: 500, retryable: false },
} as const satisfies Record<string, { status: number; retryable: boolean }>;

export type ErrorCode = keyof typeof ERRORS;

export type ErrorDetail = Readonly<Record<string, string | number | boolean | null>>;

/** Wire shape of every error response (sent with Cache-Control: no-store). */
export interface ErrorBody {
  error: { code: ErrorCode; message: string; detail?: ErrorDetail };
}

export function isErrorCode(value: string): value is ErrorCode {
  return Object.hasOwn(ERRORS, value);
}

export class ApiError extends Error {
  override readonly name = "ApiError";
  readonly code: ErrorCode;
  readonly detail: ErrorDetail | undefined;

  constructor(code: ErrorCode, message: string, detail?: ErrorDetail) {
    super(message);
    this.code = code;
    this.detail = detail;
  }

  get status(): number {
    return ERRORS[this.code].status;
  }

  get retryable(): boolean {
    return ERRORS[this.code].retryable;
  }

  toBody(): ErrorBody {
    return this.detail === undefined
      ? { error: { code: this.code, message: this.message } }
      : { error: { code: this.code, message: this.message, detail: this.detail } };
  }
}
