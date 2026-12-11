/**
 * OKX Onchain OS request signing (okx/NOTES.md): HMAC-SHA256 over
 * `timestamp + METHOD + requestPath + body` encoded as Base64, sent in the
 * `OK-ACCESS-*` headers. For GET requests `requestPath` includes the leading `?`
 * and query string and `body` is empty. Signed headers must never be logged.
 */
import { createHmac } from "node:crypto";
import type { UnixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";

export interface OkxCredentials {
  readonly key: Secret;
  readonly secret: Secret;
  readonly passphrase: Secret;
  /** Optional public project id; omitted from headers when null. */
  readonly project: string | null;
}

export interface OkxSignRequest {
  readonly method: "GET" | "POST";
  /** Path including leading `?query` for GET requests. */
  readonly pathWithQuery: string;
  /** Exact raw JSON body for POST; empty for GET. */
  readonly body?: string;
  readonly now: UnixMs;
}

/** UTC ISO-8601 timestamp with milliseconds, matching OKX's `OK-ACCESS-TIMESTAMP`. */
export function okxTimestamp(now: UnixMs): string {
  return new Date(now).toISOString();
}

/** Canonical prehash string: `timestamp + METHOD + requestPath + body`. */
export function okxPrehash(
  timestamp: string,
  method: "GET" | "POST",
  pathWithQuery: string,
  body = "",
): string {
  return `${timestamp}${method}${pathWithQuery}${body}`;
}

/** Base64(HMAC-SHA256(secret, prehash)). */
export function okxSign(
  secret: Secret,
  timestamp: string,
  method: "GET" | "POST",
  pathWithQuery: string,
  body = "",
): string {
  return createHmac("sha256", secret.reveal())
    .update(okxPrehash(timestamp, method, pathWithQuery, body))
    .digest("base64");
}

/**
 * Signed authentication headers for one OKX API call.
 * Callers must pass these directly to `providerCall` and never log them.
 */
export function okxAuthHeaders(
  credentials: OkxCredentials,
  request: OkxSignRequest,
): Record<string, string> {
  const timestamp = okxTimestamp(request.now);
  const sign = okxSign(
    credentials.secret,
    timestamp,
    request.method,
    request.pathWithQuery,
    request.body ?? "",
  );
  const headers: Record<string, string> = {
    "OK-ACCESS-KEY": credentials.key.reveal(),
    "OK-ACCESS-SIGN": sign,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": credentials.passphrase.reveal(),
  };
  if (credentials.project !== null && credentials.project !== "") {
    headers["OK-ACCESS-PROJECT"] = credentials.project;
  }
  return headers;
}
