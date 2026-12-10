/**
 * JSON-RPC over the injected fetch: one POST, a timeout, exact JSON and typed failures. The
 * URL may carry a key, so only its origin is ever logged or put in an error.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { type JsonExact, type JsonObject, parseJsonExact } from "../json";

export type RpcFailure =
  /** The node answered with a JSON-RPC error. */
  | "rpc_error"
  /** -32015: the transaction version is above maxSupportedTransactionVersion. */
  | "unsupported_version"
  /** HTTP 429 or a JSON-RPC rate-limit error. */
  | "rate_limited"
  /** We hold back before calling: the per-URL budget would be exceeded. */
  | "paced"
  /** We hold back before calling: a recent 429 started a back-off. */
  | "backing_off"
  | "unreachable"
  | "timeout"
  | "bad_response";

export class RpcError extends Error {
  override readonly name = "RpcError";
  readonly kind: RpcFailure;
  /** JSON-RPC error code, when the node gave one. */
  readonly code: number | null;
  /** HTTP status, when there was a response. */
  readonly status: number | null;

  constructor(
    kind: RpcFailure,
    message: string,
    code: number | null = null,
    status = null as number | null,
  ) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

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
  fetch: FetchFn;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Per request; default 10 s. */
  timeoutMs?: number;
}

export interface Transport {
  /** The URL's origin: the only part that may be logged. */
  readonly origin: string;
  /** Posts one request or a batch; `label` names it in logs (a method name, never a URL). */
  post(body: JsonRpcRequest | JsonRpcRequest[], label: string): Promise<JsonExact>;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
/** Solana's "transaction version not supported" error. */
export const UNSUPPORTED_VERSION_CODE = -32015;
const RATE_LIMIT_CODES = new Set([429, -32429]);

function isObject(value: JsonExact | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Maps a JSON-RPC `error` member to a typed RpcError; the node's text stays in logs only. */
export function rpcErrorOf(error: JsonExact | undefined, method: string): RpcError {
  const code = isObject(error) && typeof error["code"] === "number" ? error["code"] : null;
  if (code === UNSUPPORTED_VERSION_CODE) {
    return new RpcError("unsupported_version", `${method}: unsupported transaction version`, code);
  }
  if (code !== null && RATE_LIMIT_CODES.has(code)) {
    return new RpcError("rate_limited", `${method}: rate limited`, code);
  }
  return new RpcError("rpc_error", `${method}: rpc error ${code ?? "without code"}`, code);
}

/** The `result` of one JSON-RPC response, or its error as an RpcError. */
export function resultOf(response: JsonExact | undefined, method: string): JsonExact {
  if (!isObject(response)) throw new RpcError("bad_response", `${method}: not a JSON-RPC response`);
  if (response["error"] !== undefined && response["error"] !== null) {
    throw rpcErrorOf(response["error"], method);
  }
  if (!("result" in response)) throw new RpcError("bad_response", `${method}: no result`);
  return response["result"] ?? null;
}

export function createTransport(options: TransportOptions): Transport {
  const { url, fetch, clock, timers, log } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const origin = url.origin;
  const done = (label: string, start: number, status: number | null, outcome: string) => {
    log.debug("upstream.call", {
      host: origin,
      endpoint: label,
      status,
      ms: clock.now() - start,
      outcome,
    });
  };

  return {
    origin,
    async post(body, label) {
      const payload = JSON.stringify(body);
      const start = clock.now();
      const abort = new AbortController();
      const timer = timers.setTimeout(() => abort.abort(), timeoutMs);
      let response: Response;
      let text: string;
      try {
        response = await fetch(url.reveal(), {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: payload,
          signal: abort.signal,
        });
        text = await response.text();
      } catch {
        const kind = abort.signal.aborted ? "timeout" : "unreachable";
        done(label, start, null, kind);
        throw new RpcError(kind, `${label}: ${kind === "timeout" ? "timed out" : "unreachable"}`);
      } finally {
        timers.clearTimeout(timer);
      }
      if (response.status === 429) {
        done(label, start, 429, "rate_limited");
        throw new RpcError("rate_limited", `${label}: rate limited`, null, 429);
      }
      if (!response.ok) {
        done(label, start, response.status, "unreachable");
        throw new RpcError(
          "unreachable",
          `${label}: http ${response.status}`,
          null,
          response.status,
        );
      }
      try {
        const parsed = parseJsonExact(text);
        done(label, start, response.status, "ok");
        return parsed;
      } catch {
        done(label, start, response.status, "bad_response");
        throw new RpcError("bad_response", `${label}: not JSON`, null, response.status);
      }
    },
  };
}
