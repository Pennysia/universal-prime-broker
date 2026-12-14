/**
 * The one HTTP helper for quote providers (design 2.1): `startedAt` is stamped before the fetch
 * (an offer's `quotedAt`), a per-call timeout on injected timers, the caller's abort signal,
 * no redirects, a 1 MiB body cap and a closed set of outcomes. It never throws, never retries
 * and never logs a URL, a query, a header or a body: only the provider, the endpoint template,
 * the HTTP status, the time taken and the outcome.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { ProviderId, ProviderStatus } from "@upb/core/model/offer";
import type { Clock, FetchFn, Logger, Timers } from "@upb/core/model/runtime";

export const PROVIDER_TIMEOUT_MS = 2_500;
export const MAX_PROVIDER_BODY_BYTES = 1024 * 1024;

export type ProviderFailure = Exclude<ProviderStatus, "ok">;

export interface HttpCall {
  provider: ProviderId;
  /** Endpoint template for logs, e.g. "GET /swap/v2/build". Never the URL. */
  endpoint: string;
  url: URL;
  method: "GET" | "POST";
  /** Serialised as JSON for POST, unless `rawBody` is supplied (for signed exact JSON bytes). */
  body?: unknown;
  /** Exact UTF-8 body string for POST (e.g. HMAC-signed compact JSON). */
  rawBody?: string;
  headers?: Readonly<Record<string, string>>;
  timeoutMs?: number;
  /** Optional custom JSON parser (e.g. `@upb/solana/json` `parseJsonExact`); defaults to `JSON.parse`. */
  parseJson?: (text: string) => unknown;
}

export interface HttpDeps {
  fetch: FetchFn;
  clock: Clock;
  log: Logger;
  /** Aborts on the request deadline or client disconnect. */
  signal: AbortSignal;
  /** Without timers there is no per-call timeout; the caller's signal still applies. */
  timers: Timers | null;
}

export type HttpAnswer =
  | { ok: true; json: unknown; startedAt: UnixMs; headers: Headers }
  | {
      ok: false;
      /** The default mapping; a provider may refine it from `httpStatus` and `body`. */
      status: ProviderFailure;
      startedAt: UnixMs;
      httpStatus: number | null;
      /** The parsed JSON error body, when there was one (for the provider's own mapping). */
      body: unknown;
      /** From Retry-After on a 429; null when absent, unparsable or ≤ 0. */
      retryAfterMs: number | null;
      headers: Headers | null;
    };

/** Retry-After as seconds or an HTTP date; ≤ 0 is treated as absent (docs/spikes F2). */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (/^\d{1,6}$/.test(text)) {
    const ms = Number.parseInt(text, 10) * 1000;
    return ms > 0 ? ms : null;
  }
  const at = Date.parse(text);
  if (Number.isNaN(at)) return null;
  return at - now > 0 ? at - now : null;
}

/** Reads the body up to `max` bytes; null when it is larger. */
export async function readCapped(response: Response, max: number): Promise<string | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number.parseInt(declared, 10) > max) {
    await response.body?.cancel();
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
    if (size > max) {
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
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function parseJson(
  text: string | null,
  parse: (text: string) => unknown = JSON.parse,
): { ok: true; json: unknown } | { ok: false } {
  if (text === null || text === "") return { ok: false };
  try {
    return { ok: true, json: parse(text) };
  } catch {
    return { ok: false };
  }
}

/** The default meaning of a non-200 status; providers refine 400 and 422 themselves. */
export function statusFor(httpStatus: number): ProviderFailure {
  if (httpStatus === 429) return "rate_limited";
  if (httpStatus === 408 || httpStatus === 504) return "timeout";
  if (httpStatus >= 500) return "unavailable";
  if (httpStatus === 401 || httpStatus === 403) return "unavailable";
  return "invalid_response";
}

export async function providerCall(call: HttpCall, deps: HttpDeps): Promise<HttpAnswer> {
  const startedAt = unixMs(deps.clock.now());
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  if (deps.signal.aborted) controller.abort();
  else deps.signal.addEventListener("abort", onAbort, { once: true });
  const timer =
    deps.timers === null
      ? null
      : deps.timers.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, call.timeoutMs ?? PROVIDER_TIMEOUT_MS);

  const finish = (answer: HttpAnswer, httpStatus: number | null): HttpAnswer => {
    if (timer !== null) deps.timers?.clearTimeout(timer);
    deps.signal.removeEventListener("abort", onAbort);
    deps.log[answer.ok ? "debug" : "warn"]("upstream.call", {
      host: call.url.host,
      provider: call.provider,
      endpoint: call.endpoint,
      status: httpStatus,
      ms: deps.clock.now() - startedAt,
      outcome: answer.ok ? "ok" : answer.status,
    });
    return answer;
  };
  const failure = (
    status: ProviderFailure,
    httpStatus: number | null,
    extra: { body?: unknown; retryAfterMs?: number | null; headers?: Headers | null } = {},
  ): HttpAnswer =>
    finish(
      {
        ok: false,
        status,
        startedAt,
        httpStatus,
        body: extra.body ?? null,
        retryAfterMs: extra.retryAfterMs ?? null,
        headers: extra.headers ?? null,
      },
      httpStatus,
    );
  const aborted = () => (timedOut || deps.signal.aborted ? "timeout" : "unavailable");

  if (controller.signal.aborted) return failure("timeout", null);
  let response: Response;
  try {
    const init: RequestInit = {
      method: call.method,
      headers: {
        accept: "application/json",
        ...(call.method === "POST" ? { "content-type": "application/json" } : {}),
        ...call.headers,
      },
      redirect: "error",
      signal: controller.signal,
    };
    if (call.method === "POST") init.body = call.rawBody ?? JSON.stringify(call.body ?? null);
    response = await deps.fetch(call.url, init);
  } catch {
    // Network error, our timeout, the caller's abort, or a refused redirect.
    return failure(aborted(), null);
  }
  let text: string | null;
  try {
    text = await readCapped(response, MAX_PROVIDER_BODY_BYTES);
  } catch {
    return failure(controller.signal.aborted ? aborted() : "invalid_response", response.status);
  }
  const body = parseJson(text, call.parseJson);
  if (response.status !== 200 && response.status !== 201) {
    const retryAfterMs =
      response.status === 429
        ? parseRetryAfter(response.headers.get("retry-after"), deps.clock.now())
        : null;
    return failure(statusFor(response.status), response.status, {
      body: body.ok ? body.json : null,
      retryAfterMs,
      headers: response.headers,
    });
  }
  if (!body.ok) return failure("invalid_response", 200, { headers: response.headers });
  return finish({ ok: true, json: body.json, startedAt, headers: response.headers }, 200);
}
