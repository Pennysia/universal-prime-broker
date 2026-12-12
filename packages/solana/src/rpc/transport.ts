/**
 * JSON-RPC over the injected fetch: one POST (plus optional single failover retry against a
 * configured fallback URL on 429, 5xx, timeout, or unreachable), exact JSON, body cap, no
 * redirects, and typed failures. URLs may carry keys, so only their origin is ever logged.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { type JsonExact, parseJsonExact } from "../json";
import {
  isAlreadyProcessed,
  isJsonRpcRateLimit,
  isNodeUnhealthy,
  NODE_UNHEALTHY_CODE,
  RpcError,
  type RpcFailure,
  resultOf,
  rpcErrorOf,
  UNSUPPORTED_VERSION_CODE,
} from "./errors";

export {
  isAlreadyProcessed,
  isNodeUnhealthy,
  NODE_UNHEALTHY_CODE,
  RpcError,
  type RpcFailure,
  resultOf,
  rpcErrorOf,
  UNSUPPORTED_VERSION_CODE,
};

/** What we send: plain JSON (no bigint; JSON.stringify cannot write one). */
export type JsonParam =
  | null
  | boolean
  | number
  | string
  | JsonParam[]
  | { [key: string]: JsonParam };

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: JsonParam[];
}

export interface TransportOptions {
  url: SecretUrl;
  /** Optional secondary RPC URL retried once on primary 429, 5xx, timeout, or unreachable. */
  fallbackUrl?: SecretUrl | null;
  fetch: FetchFn;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Per request; default 10 s. */
  timeoutMs?: number;
  /** Response body cap in bytes; default MAX_RPC_BODY_BYTES (8 MiB). */
  maxBodyBytes?: number;
}

export interface Transport {
  /** The primary URL's origin: the only part that may be logged. */
  readonly origin: string;
  /** Posts one request or a batch; `label` names it in logs (a method name, never a URL). */
  post(
    body: JsonRpcRequest | JsonRpcRequest[],
    label: string,
    signal?: AbortSignal,
  ): Promise<JsonExact>;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
/** Maximum accepted JSON-RPC response size (8 MiB). */
export const MAX_RPC_BODY_BYTES = 8 * 1024 * 1024;

/** Reads `response` up to `maxBytes`; cancels the body and returns null on overflow. */
async function readCappedBody(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const length = Number.parseInt(declared, 10);
    if (Number.isFinite(length) && length > maxBytes) {
      await response.body?.cancel();
      return null;
    }
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function shouldFailover(error: RpcError, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return false;
  if (error.kind === "rate_limited" || error.kind === "timeout") return true;
  return error.kind === "unreachable" && (error.status === null || error.status >= 500);
}

export function createTransport(options: TransportOptions): Transport {
  const { url, fetch, clock, timers, log } = options;
  const fallbackUrl = options.fallbackUrl ?? null;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_RPC_BODY_BYTES;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`transport: timeoutMs ${timeoutMs} must be > 0`);
  }
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RangeError(`transport: maxBodyBytes ${maxBodyBytes} must be a positive integer`);
  }
  const origin = url.origin;
  const done = (
    host: string,
    label: string,
    start: number,
    status: number | null,
    outcome: string,
  ) => {
    log.debug("upstream.call", {
      host,
      endpoint: label,
      status,
      ms: clock.now() - start,
      outcome,
    });
  };

  async function postOnce(
    target: SecretUrl,
    payload: string,
    label: string,
    signal: AbortSignal | undefined,
  ): Promise<JsonExact> {
    const host = target.origin;
    const start = clock.now();
    if (signal?.aborted) {
      done(host, label, start, null, "aborted");
      throw new RpcError("aborted", `${label}: aborted`);
    }
    const abort = new AbortController();
    let timedOut = false;
    const onAbort = () => abort.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = timers.setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, timeoutMs);
    let response: Response;
    let bytes: Uint8Array | null;
    try {
      response = await fetch(target.reveal(), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: payload,
        redirect: "error",
        signal: abort.signal,
      });
      if (response.status === 429) {
        await response.body?.cancel();
        done(host, label, start, 429, "rate_limited");
        throw new RpcError("rate_limited", `${label}: rate limited`, null, 429);
      }
      if (!response.ok) {
        await response.body?.cancel();
        done(host, label, start, response.status, "unreachable");
        throw new RpcError(
          "unreachable",
          `${label}: http ${response.status}`,
          null,
          response.status,
        );
      }
      bytes = await readCappedBody(response, maxBodyBytes);
    } catch (error) {
      if (error instanceof RpcError) throw error;
      const kind = timedOut ? "timeout" : signal?.aborted ? "aborted" : "unreachable";
      const detail =
        kind === "timeout" ? "timed out" : kind === "aborted" ? "aborted" : "unreachable";
      done(host, label, start, null, kind);
      throw new RpcError(kind, `${label}: ${detail}`);
    } finally {
      timers.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    if (bytes === null) {
      done(host, label, start, response.status, "bad_response");
      throw new RpcError("bad_response", `${label}: response too large`, null, response.status);
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const parsed = parseJsonExact(text);
      done(host, label, start, response.status, "ok");
      return parsed;
    } catch {
      done(host, label, start, response.status, "bad_response");
      throw new RpcError("bad_response", `${label}: not JSON`, null, response.status);
    }
  }

  return {
    origin,
    async post(body, label, signal) {
      const payload = JSON.stringify(body);
      try {
        const parsed = await postOnce(url, payload, label, signal);
        if (fallbackUrl !== null && !signal?.aborted && isJsonRpcRateLimit(parsed)) {
          return await postOnce(fallbackUrl, payload, label, signal);
        }
        return parsed;
      } catch (error) {
        if (fallbackUrl !== null && error instanceof RpcError && shouldFailover(error, signal)) {
          return await postOnce(fallbackUrl, payload, label, signal);
        }
        throw error;
      }
    },
  };
}
