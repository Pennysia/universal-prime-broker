/**
 * Maps LiquidMesh HTTP and JSON envelope errors (`{ code, msg | message }`) to our closed
 * `ProviderStatus` set. Never forwards upstream error text to clients.
 * Sources: docs.liquidmesh.io/docs/error-codes, docs/access-eligibility-and-ip-screening,
 * docs/overview, and reference/quote-3 (2026-12-11).
 */
import { type HttpAnswer, type ProviderFailure, parseRetryAfter } from "../http-source";
import { asRecord } from "../instruction";

export interface LiquidMeshMappedError {
  readonly status: ProviderFailure;
  readonly rateLimited: boolean;
  readonly retryAfterMs: number | null;
  readonly reason: string;
}

/** No route, size/liquidity bounds, security engine rejection (42000), restricted bStock (42107). */
const NO_ROUTE_CODES = new Set([20001, 40102, 40103, 40104, 40105, 40106, 41106, 42000, 42107]);

/** Auth/IP/compliance blocks and transient upstream/quote-expiry failures. */
const UNAVAILABLE_CODES = new Set([42103, 42104, 42106, 41107, 41108, 50001, 51002, 51110, 51111]);

const RATE_LIMITED_CODE = 40001;

function readCode(body: unknown): number | null {
  const rec = asRecord(body);
  const code = rec?.["code"];
  return typeof code === "number" && Number.isSafeInteger(code) ? code : null;
}

function reasonForCode(code: number): string {
  if (code === 42106) return "ip_restricted";
  if (code === 42103) return "invalid_api_key";
  if (code === 42104) return "invalid_ip";
  if (code === 42107) return "bstock_restricted";
  if (code === 42000) return "security_rejected";
  return `code_${code}`;
}

function mapCode(code: number, retryAfterMs: number | null): LiquidMeshMappedError | null {
  if (code === RATE_LIMITED_CODE) {
    return { status: "rate_limited", rateLimited: true, retryAfterMs, reason: "code_40001" };
  }
  if (NO_ROUTE_CODES.has(code)) {
    return {
      status: "no_route",
      rateLimited: false,
      retryAfterMs: null,
      reason: reasonForCode(code),
    };
  }
  if (UNAVAILABLE_CODES.has(code)) {
    return {
      status: "unavailable",
      rateLimited: false,
      retryAfterMs: null,
      reason: reasonForCode(code),
    };
  }
  return null;
}

/** Refines a non-200 or transport-failed `providerCall` answer. */
export function liquidMeshHttpFailure(
  answer: Extract<HttpAnswer, { ok: false }>,
  nowMs: number,
): LiquidMeshMappedError {
  const retryAfterMs =
    answer.retryAfterMs ?? parseRetryAfter(answer.headers?.get("retry-after") ?? null, nowMs);
  if (answer.httpStatus === 429) {
    return { status: "rate_limited", rateLimited: true, retryAfterMs, reason: "http_429" };
  }
  const code = readCode(answer.body);
  if (code !== null) {
    const mapped = mapCode(code, retryAfterMs);
    if (mapped !== null) return mapped;
  }
  if (answer.httpStatus === 401 || answer.httpStatus === 403) {
    return {
      status: "unavailable",
      rateLimited: false,
      retryAfterMs: null,
      reason: `http_${answer.httpStatus}`,
    };
  }
  return {
    status: answer.status,
    rateLimited: false,
    retryAfterMs: null,
    reason: code !== null ? `code_${code}` : `http_${answer.httpStatus ?? "transport"}`,
  };
}

/**
 * Inspects an HTTP 200 JSON body for non-zero LiquidMesh envelope codes (e.g. `20001` path not
 * found or `40001` rate limit). Returns `null` when `code === 0`.
 */
export function liquidMeshEnvelopeFailure(
  json: unknown,
  headers: Headers,
  nowMs: number,
): LiquidMeshMappedError | null {
  const rec = asRecord(json);
  if (rec === null) {
    return {
      status: "invalid_response",
      rateLimited: false,
      retryAfterMs: null,
      reason: "not_an_object",
    };
  }
  const code = rec["code"];
  if (code === 0) return null;
  if (typeof code !== "number" || !Number.isSafeInteger(code)) {
    return {
      status: "invalid_response",
      rateLimited: false,
      retryAfterMs: null,
      reason: "invalid_code",
    };
  }
  const retryAfterMs = parseRetryAfter(headers.get("retry-after"), nowMs);
  return (
    mapCode(code, retryAfterMs) ?? {
      status: "invalid_response",
      rateLimited: false,
      retryAfterMs: null,
      reason: `code_${code}`,
    }
  );
}
