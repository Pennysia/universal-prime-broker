/**
 * Binance Wallet Web3 API request signing (binance/NOTES.md): HMAC-SHA256 over
 * `timestamp + METHOD + pathWithQuery + body` encoded as Base64, sent in the
 * `X-OC-*` headers. Every Web3 Trading API path MUST carry the `/build/` prefix
 * in the signed prehash string (omitting it fails with 40102), and every call
 * sends a unique `X-OC-NONCE` so identical requests within one millisecond are
 * never refused as replays (40103). Signed headers must never be logged.
 */
import { createHmac, randomUUID } from "node:crypto";
import type { UnixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";

/** Required path prefix on all Binance Web3 Trading API requests. */
export const BINANCE_PATH_PREFIX = "/build/";

export interface BinanceCredentials {
  readonly key: Secret;
  readonly secret: Secret;
}

export interface BinanceSignRequest {
  readonly method: "GET" | "POST";
  /** Full request path including the `/build/` prefix and `?query` for GET. */
  readonly pathWithQuery: string;
  /** Exact raw JSON body for POST; empty for GET. */
  readonly body?: string;
  readonly now: UnixMs;
  /** Optional explicit nonce for deterministic tests; defaults to a fresh UUIDv4. */
  readonly nonce?: string;
}

/** UTC ISO-8601 timestamp with milliseconds, matching `X-OC-TIMESTAMP`. */
export function binanceTimestamp(now: UnixMs): string {
  return new Date(now).toISOString();
}

/**
 * Canonical prehash string: `timestamp + METHOD + pathWithQuery + body`.
 * Fails closed when `pathWithQuery` omits the mandatory `/build/` prefix.
 */
export function binancePrehash(
  timestamp: string,
  method: "GET" | "POST",
  pathWithQuery: string,
  body = "",
): string {
  if (!pathWithQuery.startsWith(BINANCE_PATH_PREFIX)) {
    throw new RangeError(`binance: signed path must start with ${BINANCE_PATH_PREFIX}`);
  }
  return `${timestamp}${method}${pathWithQuery}${body}`;
}

/** Base64(HMAC-SHA256(secret, prehash)). */
export function binanceSign(
  secret: Secret,
  timestamp: string,
  method: "GET" | "POST",
  pathWithQuery: string,
  body = "",
): string {
  return createHmac("sha256", secret.reveal())
    .update(binancePrehash(timestamp, method, pathWithQuery, body))
    .digest("base64");
}

/**
 * Signed authentication headers for one Binance Web3 API call.
 * Callers must pass these directly to `providerCall` and never log them.
 */
export function binanceAuthHeaders(
  credentials: BinanceCredentials,
  request: BinanceSignRequest,
): Record<string, string> {
  const timestamp = binanceTimestamp(request.now);
  const nonce = request.nonce ?? randomUUID();
  if (nonce.trim() === "") {
    throw new RangeError("binance: nonce must be non-empty");
  }
  const sign = binanceSign(
    credentials.secret,
    timestamp,
    request.method,
    request.pathWithQuery,
    request.body ?? "",
  );
  return {
    "X-OC-APIKEY": credentials.key.reveal(),
    "X-OC-TIMESTAMP": timestamp,
    "X-OC-NONCE": nonce,
    "X-OC-SIGN": sign,
  };
}
