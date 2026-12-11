/**
 * Bitget Wallet Web3 Trading API request signing (bitget/NOTES.md):
 * `x-api-signature` = Base64(HMAC-SHA256(secret, compactSortedJson)) over a flat
 * string map containing `apiPath` (without query string), `body` (the exact raw
 * UTF-8 body string sent on the wire), any query parameters, `x-api-key`, and
 * `x-api-timestamp` (unix milliseconds, ±10 min window). Signed headers must never
 * be logged.
 */
import { createHmac } from "node:crypto";
import type { UnixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";

export interface BitgetCredentials {
  readonly key: Secret;
  readonly secret: Secret;
}

export interface BitgetSignRequest {
  /** Request pathname without query string, e.g. `/bgw-pro/swapx/pro/quote`. */
  readonly apiPath: string;
  /** Exact raw UTF-8 body string sent on the wire (`""` when absent). */
  readonly body?: string;
  /** Optional query parameters, when any are present in the URL. */
  readonly query?: Readonly<Record<string, string>>;
  readonly now: UnixMs;
}

const RESERVED_KEYS = new Set(["apiPath", "body", "x-api-key", "x-api-timestamp"]);

/** Millisecond unix timestamp string for `x-api-timestamp`. */
export function bitgetTimestamp(now: UnixMs): string {
  return String(now);
}

/**
 * Canonical compact JSON signing payload with keys sorted in ascending UTF-16
 * code-unit order (matching Go `json.Marshal(map[string]string)`, Java `TreeMap`,
 * and Bitget Wallet's official TypeScript SDK). Serialized manually so numeric-like
 * query keys cannot be reordered ahead of string keys by JS object enumeration.
 */
export function bitgetSignPayload(args: {
  readonly apiPath: string;
  readonly body: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly apiKey: string;
  readonly timestamp: string;
}): string {
  const entries = new Map<string, string>();
  if (args.query !== undefined) {
    for (const [k, v] of Object.entries(args.query)) {
      if (RESERVED_KEYS.has(k)) {
        throw new RangeError(`bitgetSignPayload: query key collides with reserved field ${k}`);
      }
      entries.set(k, v);
    }
  }
  entries.set("apiPath", args.apiPath);
  entries.set("body", args.body);
  entries.set("x-api-key", args.apiKey);
  entries.set("x-api-timestamp", args.timestamp);

  const sortedKeys = [...entries.keys()].sort();
  const pairs = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${JSON.stringify(entries.get(key) ?? "")}`,
  );
  return `{${pairs.join(",")}}`;
}

/** Base64(HMAC-SHA256(secret, payload)). */
export function bitgetSign(secret: Secret, payload: string): string {
  return createHmac("sha256", secret.reveal()).update(payload).digest("base64");
}

/**
 * Signed authentication headers for one Bitget Wallet API call.
 * Callers must pass the exact `request.body` string as `rawBody` in `providerCall`
 * and never log these headers.
 */
export function bitgetAuthHeaders(
  credentials: BitgetCredentials,
  request: BitgetSignRequest,
): Record<string, string> {
  const apiKey = credentials.key.reveal();
  const timestamp = bitgetTimestamp(request.now);
  const payload = bitgetSignPayload({
    apiPath: request.apiPath,
    body: request.body ?? "",
    ...(request.query === undefined ? {} : { query: request.query }),
    apiKey,
    timestamp,
  });
  return {
    "x-api-key": apiKey,
    "x-api-timestamp": timestamp,
    "x-api-signature": bitgetSign(credentials.secret, payload),
  };
}
