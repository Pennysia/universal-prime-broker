/**
 * JSON-RPC over the injected fetch: one POST, a timeout, exact JSON, body cap, no redirects,
 * and typed failures. The URL may carry a key, so only its origin is ever logged or put in an
 * error.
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
  /** The caller's AbortSignal fired before the call finished. */
  | "aborted"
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
  /** True when the node reported the transaction was already processed. */
  readonly alreadyProcessed: boolean;

  constructor(
    kind: RpcFailure,
    message: string,
    code: number | null = null,
    status = null as number | null,
    alreadyProcessed = false,
  ) {
    super(message);
    this.kind = kind;
    this.code = code;
    this.status = status;
    this.alreadyProcessed = alreadyProcessed;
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
  /** Response body cap in bytes; default MAX_RPC_BODY_BYTES (8 MiB). */
  maxBodyBytes?: number;
}

export interface Transport {
  /** The URL's origin: the only part that may be logged. */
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
/** Solana's "transaction version not supported" error. */
export const UNSUPPORTED_VERSION_CODE = -32015;
/** Solana's "node is unhealthy / behind" error. */
export const NODE_UNHEALTHY_CODE = -32005;
const RATE_LIMIT_CODES = new Set([429, -32429]);
const ALREADY_PROCESSED_RE = /already\s+(?:been\s+)?processed|AlreadyProcessed/i;

function isObject(value: JsonExact | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when `error` represents Solana's -32005 (NodeUnhealthy / behind) error. */
export function isNodeUnhealthy(error: unknown): boolean {
  if (error instanceof RpcError) return error.code === NODE_UNHEALTHY_CODE;
  if (typeof error !== "object" || error === null) return false;
  const obj = error as Record<string, unknown>;
  if (obj["code"] === NODE_UNHEALTHY_CODE) return true;
  const detail = obj["detail"];
  return (
    typeof detail === "object" &&
    detail !== null &&
    (detail as Record<string, unknown>)["code"] === NODE_UNHEALTHY_CODE
  );
}

/** True when `error` reports that a transaction has already been processed. */
export function isAlreadyProcessed(error: unknown): boolean {
  if (error instanceof RpcError) return error.alreadyProcessed;
  if (typeof error === "string") return ALREADY_PROCESSED_RE.test(error);
  if (typeof error !== "object" || error === null) return false;
  const obj = error as Record<string, unknown>;
  if (typeof obj["message"] === "string" && ALREADY_PROCESSED_RE.test(obj["message"])) return true;
  if (typeof obj["raw"] === "string" && ALREADY_PROCESSED_RE.test(obj["raw"])) return true;
  const data = obj["data"];
  if (typeof data === "object" && data !== null) {
    const err = (data as Record<string, unknown>)["err"];
    if (typeof err === "string" && ALREADY_PROCESSED_RE.test(err)) return true;
  }
  const detail = obj["detail"];
  return (
    typeof detail === "object" &&
    detail !== null &&
    (detail as Record<string, unknown>)["alreadyProcessed"] === true
  );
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
  return new RpcError(
    "rpc_error",
    `${method}: rpc error ${code ?? "without code"}`,
    code,
    null,
    isAlreadyProcessed(error),
  );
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

export function createTransport(options: TransportOptions): Transport {
  const { url, fetch, clock, timers, log } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBodyBytes = options.maxBodyBytes ?? MAX_RPC_BODY_BYTES;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`transport: timeoutMs ${timeoutMs} must be > 0`);
  }
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RangeError(`transport: maxBodyBytes ${maxBodyBytes} must be a positive integer`);
  }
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
    async post(body, label, signal) {
      const start = clock.now();
      if (signal?.aborted) {
        done(label, start, null, "aborted");
        throw new RpcError("aborted", `${label}: aborted`);
      }
      const payload = JSON.stringify(body);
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
        response = await fetch(url.reveal(), {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: payload,
          redirect: "error",
          signal: abort.signal,
        });
        if (response.status === 429) {
          await response.body?.cancel();
          done(label, start, 429, "rate_limited");
          throw new RpcError("rate_limited", `${label}: rate limited`, null, 429);
        }
        if (!response.ok) {
          await response.body?.cancel();
          done(label, start, response.status, "unreachable");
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
        done(label, start, null, kind);
        throw new RpcError(kind, `${label}: ${detail}`);
      } finally {
        timers.clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
      if (bytes === null) {
        done(label, start, response.status, "bad_response");
        throw new RpcError("bad_response", `${label}: response too large`, null, response.status);
      }
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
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
