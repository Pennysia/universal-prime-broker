/**
 * Typed Solana JSON-RPC errors and response extraction helpers.
 * Node error messages stay out of thrown RpcError messages so raw upstream text never leaks.
 */
import type { JsonExact, JsonObject } from "../json";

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

/** Solana's "transaction version not supported" error. */
export const UNSUPPORTED_VERSION_CODE = -32015;
/** Solana's "node is unhealthy / behind" error. */
export const NODE_UNHEALTHY_CODE = -32005;
const RATE_LIMIT_CODES = new Set([429, -32429]);
const ALREADY_PROCESSED_RE = /already\s+(?:been\s+)?processed|AlreadyProcessed/i;

function isObject(value: JsonExact | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when a parsed JSON-RPC response (or batch item) carries a rate-limit error code. */
export function isJsonRpcRateLimit(parsed: JsonExact): boolean {
  const check = (item: JsonExact): boolean => {
    if (!isObject(item)) return false;
    const err = item["error"];
    return isObject(err) && typeof err["code"] === "number" && RATE_LIMIT_CODES.has(err["code"]);
  };
  return Array.isArray(parsed) ? parsed.some(check) : check(parsed);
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
