/**
 * The paced caller every RPC read goes through: single calls and JSON-RPC batches of ≤ 10,
 * each item counted against the pacer and the counters. Failures become ApiErrors from the
 * closed catalogue; the node's own text never leaves this module.
 */
import { ApiError, type ErrorDetail } from "@upb/core/model/errors";
import type { JsonExact } from "../json";
import type { UpstreamCounters } from "../types";
import type { Pacer } from "./pace";
import {
  type JsonParam,
  type JsonRpcRequest,
  RpcError,
  resultOf,
  rpcErrorOf,
  type Transport,
} from "./transport";

export const MAX_BATCH = 10;

export type BatchItem = { ok: true; result: JsonExact } | { ok: false; error: ApiError };

export interface RpcCaller {
  /** One paced call; throws ApiError. */
  call(method: string, params: JsonParam[]): Promise<JsonExact>;
  /** Items in order, each with its own result or error; throws when a whole batch fails. */
  batch(method: string, paramsList: readonly JsonParam[][]): Promise<BatchItem[]>;
  counters(): Readonly<UpstreamCounters>;
}

/** The ApiError for an RPC failure (detail carries our kind, node code, and typed flags only). */
export function apiErrorOf(error: unknown, method: string): ApiError {
  if (error instanceof ApiError) return error;
  if (!(error instanceof RpcError)) {
    return new ApiError("upstream_unavailable", "Solana RPC failed", {
      method,
      reason: "internal",
    });
  }
  const detail: ErrorDetail = error.alreadyProcessed
    ? { method, reason: error.kind, code: error.code, alreadyProcessed: true }
    : { method, reason: error.kind, code: error.code };
  if (error.kind === "paced") {
    return new ApiError("budget_exhausted", "Solana RPC budget is spent for now", detail);
  }
  return new ApiError("upstream_unavailable", "Solana RPC is unavailable", detail);
}

export function createCaller(deps: { transport: Transport; pacer: Pacer }): RpcCaller {
  const { transport, pacer } = deps;
  const counters: UpstreamCounters = { calls: 0, rateLimited: 0, errors: 0 };
  let nextId = 1;

  const fail = (error: unknown, method: string, items: number): ApiError => {
    if (error instanceof RpcError && error.kind === "rate_limited") {
      pacer.rateLimited();
      counters.rateLimited += 1;
    }
    counters.errors += items;
    return apiErrorOf(error, method);
  };

  const request = (method: string, params: JsonParam[]): JsonRpcRequest => ({
    jsonrpc: "2.0",
    id: nextId++,
    method,
    params,
  });

  const chunk = async (method: string, paramsList: readonly JsonParam[][]) => {
    const requests = paramsList.map((params) => request(method, params));
    let body: JsonExact;
    try {
      await pacer.acquire(method, requests.length);
      counters.calls += requests.length;
      body = await transport.post(requests, `${method}[${requests.length}]`);
      if (!Array.isArray(body)) {
        // A node without batch support answers one error object for the whole batch.
        const whole = typeof body === "object" && body !== null ? body["error"] : undefined;
        throw whole === undefined
          ? new RpcError("bad_response", `${method}: batch answer is not a list`)
          : rpcErrorOf(whole, method);
      }
    } catch (error) {
      throw fail(error, method, requests.length);
    }
    const byId = new Map<unknown, JsonExact>();
    for (const item of body) {
      if (typeof item === "object" && item !== null && !Array.isArray(item))
        byId.set(item["id"], item);
    }
    return requests.map((req): BatchItem => {
      try {
        return { ok: true, result: resultOf(byId.get(req.id), method) };
      } catch (error) {
        return { ok: false, error: fail(error, method, 1) };
      }
    });
  };

  return {
    async call(method, params) {
      try {
        await pacer.acquire(method, 1);
        counters.calls += 1;
        return resultOf(await transport.post(request(method, params), method), method);
      } catch (error) {
        throw fail(error, method, 1);
      }
    },
    async batch(method, paramsList) {
      const out: BatchItem[] = [];
      const size = Math.min(MAX_BATCH, pacer.maxCost(method));
      for (let i = 0; i < paramsList.length; i += size) {
        out.push(...(await chunk(method, paramsList.slice(i, i + size))));
      }
      return out;
    },
    counters: () => ({ ...counters }),
  };
}
