/**
 * The one HTTP helper for CoinGecko and GeckoTerminal (design 4.3): a 6 s timeout on injected
 * timers, no redirects, a 2 MiB body cap and a closed set of outcomes. It never throws, never
 * logs a URL, a query or a header (the key travels in a header), and never retries.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";
import type { CgFailure, CgHost } from "./types";

export const HTTP_TIMEOUT_MS = 6_000;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** Cap Retry-After so a hostile or broken header cannot wedge CoinGecko until restart. */
export const MAX_RETRY_AFTER_MS = 10 * 60_000;

/** CoinGecko error codes that mean "this key or plan cannot do this" (job-level, design 4.2). */
export const PLAN_ERROR_CODES: ReadonlySet<number> = new Set([10005, 10010, 10011, 10012, 10013]);

export type HttpFailure = Exclude<CgFailure, "budget">;

export type HttpResult =
  | { ok: true; json: unknown; status: number; fetchedAt: UnixMs }
  | {
      ok: false;
      reason: HttpFailure;
      status: number | null;
      /** From Retry-After; null when absent, unparsable or ≤ 0 (docs/spikes F2). */
      retryAfterMs: number | null;
      /** CoinGecko `error_code` from the body, when there is one. */
      errorCode: number | null;
    };

export interface HttpRequest {
  url: URL;
  host: CgHost;
  /** Endpoint template for logs, e.g. "GT pool OHLCV minute". Never the URL. */
  endpoint: string;
  headers: Readonly<Record<string, string>>;
}

export interface HttpDeps {
  fetch: FetchFn;
  clock: Clock;
  timers: Timers;
  log: Logger;
}

/** Retry-After as seconds or an HTTP date; ≤ 0 is treated as absent, capped at 10 min. */
export function parseRetryAfter(value: string | null, now: UnixMs): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const ms = Number.parseInt(text, 10) * 1000;
    return ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : null;
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  const ms = at - now;
  return ms > 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : null;
}

/** `error_code` at the top level or under `status` (both shapes are documented). */
export function errorCodeOf(json: unknown): number | null {
  if (typeof json !== "object" || json === null) return null;
  const top = (json as Record<string, unknown>)["error_code"];
  if (typeof top === "number") return top;
  const status = (json as Record<string, unknown>)["status"];
  if (typeof status === "object" && status !== null) {
    const nested = (status as Record<string, unknown>)["error_code"];
    if (typeof nested === "number") return nested;
  }
  return null;
}

async function readCapped(response: Response): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number.parseInt(declared, 10) > MAX_BODY_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function parseJson(text: string | null): { ok: true; json: unknown } | { ok: false } {
  if (text === null || text === "") return { ok: false };
  try {
    return { ok: true, json: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function classify(status: number, errorCode: number | null): HttpFailure {
  if (errorCode !== null && PLAN_ERROR_CODES.has(errorCode)) return "plan_error";
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 403) return "plan_error";
  if (status === 404) return "not_found";
  if (status === 408 || status >= 500) return "unreachable";
  return "bad_response";
}

export async function httpJson(request: HttpRequest, deps: HttpDeps): Promise<HttpResult> {
  const started = deps.clock.now();
  const controller = new AbortController();
  const timer = deps.timers.setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  const done = (result: HttpResult): HttpResult => {
    deps.timers.clearTimeout(timer);
    deps.log.info("upstream.call", {
      host: request.url.hostname,
      endpoint: request.endpoint,
      status: result.status,
      ms: deps.clock.now() - started,
      outcome: result.ok ? "ok" : result.reason,
    });
    return result;
  };
  const failure = (
    reason: HttpFailure,
    status: number | null,
    retryAfterMs: number | null = null,
    errorCode: number | null = null,
  ): HttpResult => done({ ok: false, reason, status, retryAfterMs, errorCode });

  let response: Response;
  try {
    response = await deps.fetch(request.url, {
      method: "GET",
      headers: { accept: "application/json", ...request.headers },
      redirect: "error",
      signal: controller.signal,
    });
  } catch {
    // Network error, timeout or a redirect refused by fetch.
    return failure("unreachable", null);
  }
  let text: string | null;
  try {
    text = await readCapped(response);
  } catch {
    return failure("unreachable", response.status);
  }
  const body = parseJson(text);
  const errorCode = body.ok ? errorCodeOf(body.json) : null;
  if (response.status >= 300 && response.status < 400) {
    return failure("bad_response", response.status);
  }
  if (response.status !== 200) {
    const retryAfterMs =
      response.status === 429
        ? parseRetryAfter(response.headers.get("retry-after"), deps.clock.now())
        : null;
    return failure(classify(response.status, errorCode), response.status, retryAfterMs, errorCode);
  }
  if (text === null) return failure("bad_response", 200);
  if (!body.ok) return failure("bad_response", 200);
  if (errorCode !== null && PLAN_ERROR_CODES.has(errorCode)) {
    return failure("plan_error", 200, null, errorCode);
  }
  return done({ ok: true, json: body.json, status: 200, fetchedAt: unixMs(deps.clock.now()) });
}
