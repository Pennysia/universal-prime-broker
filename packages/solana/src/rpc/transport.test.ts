import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { testUrl } from "./test-helpers";
import { createTransport, type JsonRpcRequest, RpcError, resultOf } from "./transport";

const KEY = "POST https://rpc.test/?api-key=SECRET-KEY";
const REQ: JsonRpcRequest = { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] };

function setup(route: Parameters<typeof fixtureFetch>[0][string]) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch({ [KEY]: route });
  const transport = createTransport({
    url: testUrl(),
    fetch,
    clock,
    timers,
    log,
    timeoutMs: 5_000,
  });
  return { transport, timers, log, calls };
}

async function failure(promise: Promise<unknown>): Promise<RpcError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof RpcError)) throw new Error("expected an RpcError");
  return error;
}

describe("createTransport", () => {
  it("posts JSON-RPC and returns the exact result", async () => {
    const { transport, calls, log } = setup({
      body: '{"jsonrpc":"2.0","id":1,"result":{"value":18446744073709551615}}',
    });
    const body = await transport.post(REQ, "getSlot");
    expect(resultOf(body, "getSlot")).toEqual({ value: 2n ** 64n - 1n });
    expect(await calls[0]?.request.json()).toEqual(REQ);
    expect(log.entries[0]?.fields).toMatchObject({ host: "https://rpc.test", outcome: "ok" });
  });

  it("types a JSON-RPC error, -32015 and a rate-limit code", async () => {
    const { transport } = setup({
      json: { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "x" } },
    });
    const body = await transport.post(REQ, "getSlot");
    expect(() => resultOf(body, "getSlot")).toThrow(RpcError);
    const kinds = [-32602, -32015, 429].map((code) => {
      try {
        resultOf({ jsonrpc: "2.0", id: 1, error: { code, message: "m" } }, "getTransaction");
      } catch (e) {
        return e instanceof RpcError ? [e.kind, e.code] : null;
      }
      return null;
    });
    expect(kinds).toEqual([
      ["rpc_error", -32602],
      ["unsupported_version", -32015],
      ["rate_limited", 429],
    ]);
    expect(() => resultOf({ jsonrpc: "2.0", id: 1 }, "getSlot")).toThrow(/no result/);
  });

  it("maps HTTP 429 to rate_limited and other statuses to unreachable", async () => {
    const limited = setup({ status: 429, body: "Too many requests" });
    const e429 = await failure(limited.transport.post(REQ, "getSlot"));
    expect([e429.kind, e429.status]).toEqual(["rate_limited", 429]);
    const down = setup({ status: 503, body: "down" });
    expect((await failure(down.transport.post(REQ, "getSlot"))).kind).toBe("unreachable");
    const garbage = setup({ body: "<html>" });
    expect((await failure(garbage.transport.post(REQ, "getSlot"))).kind).toBe("bad_response");
  });

  it("times out on the injected timers", async () => {
    const { transport, timers } = setup(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const pending = failure(transport.post(REQ, "getSlot"));
    timers.tick(5_000);
    expect((await pending).kind).toBe("timeout");
    expect(timers.pending()).toBe(0);
  });

  it("reports a network failure as unreachable and never logs the key", async () => {
    const { transport, log } = setup(() => {
      throw new Error("connect ECONNREFUSED https://rpc.test/?api-key=SECRET-KEY");
    });
    const error = await failure(transport.post(REQ, "getSlot"));
    expect(error.kind).toBe("unreachable");
    expect(error.message).not.toContain("SECRET");
    expect(JSON.stringify(log.entries)).not.toContain("SECRET");
  });
});
