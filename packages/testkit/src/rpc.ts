import type { FetchFn } from "@upb/core/model/runtime";

export type RpcHandler = (params: unknown[]) => unknown;

export interface RpcCall {
  method: string;
  params: unknown[];
}

export interface FakeRpc {
  /** A fetch that speaks JSON-RPC (single or batch) to the given handlers. */
  fetch: FetchFn;
  calls: RpcCall[];
}

interface RpcRequest {
  id: unknown;
  method: string;
  params?: unknown[];
}

/**
 * A fake Solana JSON-RPC endpoint, so tests exercise the real client. A handler returns the
 * `result`; throwing `{ code, message }` returns a JSON-RPC error. Unknown methods reject.
 */
export function fakeRpc(handlers: Record<string, RpcHandler>): FakeRpc {
  const calls: RpcCall[] = [];
  const answer = (request: RpcRequest) => {
    const params = request.params ?? [];
    calls.push({ method: request.method, params });
    const handler = handlers[request.method];
    if (handler === undefined) throw new Error(`fakeRpc: unexpected method ${request.method}`);
    try {
      return { jsonrpc: "2.0", id: request.id, result: handler(params) };
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error) {
        return { jsonrpc: "2.0", id: request.id, error };
      }
      throw error;
    }
  };
  const fetch: FetchFn = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST") throw new Error("fakeRpc: JSON-RPC is POST only");
    const body = (await request.json()) as RpcRequest | RpcRequest[];
    const result = Array.isArray(body) ? body.map(answer) : answer(body);
    return new Response(JSON.stringify(result), {
      headers: { "content-type": "application/json" },
    });
  };
  return { fetch, calls };
}
