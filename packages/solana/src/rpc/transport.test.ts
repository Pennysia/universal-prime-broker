import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { testUrl } from "./test-helpers";
import {
  createTransport,
  isAlreadyProcessed,
  isNodeUnhealthy,
  type JsonRpcRequest,
  MAX_RPC_BODY_BYTES,
  NODE_UNHEALTHY_CODE,
  RpcError,
  resultOf,
  rpcErrorOf,
} from "./transport";

const KEY = "POST https://rpc.test/?api-key=SECRET-KEY";
const REQ: JsonRpcRequest = { jsonrpc: "2.0", id: 1, method: "getSlot", params: [] };

function setup(
  route: Parameters<typeof fixtureFetch>[0][string],
  extra: { maxBodyBytes?: number } = {},
) {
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
    ...extra,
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
  it("posts JSON-RPC with redirect: error and returns the exact result", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    let seenInit: RequestInit | undefined;
    const fetch: FetchFn = async (_input, init) => {
      seenInit = init;
      return new Response('{"jsonrpc":"2.0","id":1,"result":{"value":18446744073709551615}}', {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const transport = createTransport({ url: testUrl(), fetch, clock, timers, log });
    const body = await transport.post(REQ, "getSlot");
    expect(resultOf(body, "getSlot")).toEqual({ value: 2n ** 64n - 1n });
    expect(seenInit?.redirect).toBe("error");
    expect(JSON.parse(String(seenInit?.body))).toEqual(REQ);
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

  it("recognizes NodeUnhealthy (-32005) and AlreadyProcessed without leaking raw node text", () => {
    const unhealthy = rpcErrorOf(
      { code: NODE_UNHEALTHY_CODE, message: "Node is behind by 12 slots" },
      "getSlot",
    );
    expect(unhealthy.kind).toBe("rpc_error");
    expect(unhealthy.code).toBe(-32005);
    expect(unhealthy.message).not.toContain("behind");
    expect(isNodeUnhealthy(unhealthy)).toBe(true);
    expect(isNodeUnhealthy({ code: -32005 })).toBe(true);
    expect(isNodeUnhealthy({ detail: { code: -32005 } })).toBe(true);
    expect(isNodeUnhealthy(new RpcError("rpc_error", "other", -32602))).toBe(false);

    const dupByData = rpcErrorOf(
      {
        code: -32002,
        message: "Transaction simulation failed",
        data: { err: "AlreadyProcessed" },
      },
      "sendTransaction",
    );
    const dupByMsg = rpcErrorOf(
      { code: -32002, message: "This transaction has already been processed" },
      "sendTransaction",
    );
    expect(dupByData.kind).toBe("rpc_error");
    expect(dupByData.alreadyProcessed).toBe(true);
    expect(dupByData.message).not.toContain("simulation");
    expect(isAlreadyProcessed(dupByData)).toBe(true);
    expect(isAlreadyProcessed(dupByMsg)).toBe(true);
    expect(isAlreadyProcessed('"AlreadyProcessed"')).toBe(true);
    expect(isAlreadyProcessed({ raw: '"AlreadyProcessed"' })).toBe(true);
    expect(isAlreadyProcessed(unhealthy)).toBe(false);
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

  it("caps response bodies at MAX_RPC_BODY_BYTES (8 MiB) on declared content-length and streams", async () => {
    expect(MAX_RPC_BODY_BYTES).toBe(8 * 1024 * 1024);

    let declaredCancelled = false;
    const declared = setup(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(16));
            },
            cancel() {
              declaredCancelled = true;
            },
          }),
          { status: 200, headers: { "content-length": "1024" } },
        ),
      { maxBodyBytes: 128 },
    );
    const declaredErr = await failure(declared.transport.post(REQ, "getTransaction"));
    expect(declaredErr.kind).toBe("bad_response");
    expect(declaredCancelled).toBe(true);

    let streamCancelled = false;
    const streamed = setup(
      () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new Uint8Array(64).fill(0x61));
            },
            cancel() {
              streamCancelled = true;
            },
          }),
          { status: 200 },
        ),
      { maxBodyBytes: 100 },
    );
    const streamErr = await failure(streamed.transport.post(REQ, "getTransaction"));
    expect(streamErr.kind).toBe("bad_response");
    expect(streamCancelled).toBe(true);
  });

  it("classifies HTTP 200 invalid UTF-8 as bad_response with status 200", async () => {
    const { transport, log } = setup(
      () => new Response(new Uint8Array([0xff, 0xfe]), { status: 200 }),
    );
    const err = await failure(transport.post(REQ, "getSlot"));
    expect([err.kind, err.status]).toEqual(["bad_response", 200]);
    expect(log.entries[0]?.fields).toMatchObject({
      host: "https://rpc.test",
      endpoint: "getSlot",
      status: 200,
      outcome: "bad_response",
    });
  });

  it("rejects invalid maxBodyBytes and timeoutMs fail-closed with RangeError", () => {
    const clock = fixedClock();
    const base = {
      url: testUrl(),
      fetch: fixtureFetch({}).fetch,
      clock,
      timers: fakeTimers(clock),
      log: captureLog(),
    };
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1, 1.5]) {
      expect(() => createTransport({ ...base, maxBodyBytes: bad })).toThrow(RangeError);
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
      expect(() => createTransport({ ...base, timeoutMs: bad })).toThrow(RangeError);
    }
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

  it("honors a caller AbortSignal before and during a request without leaking timers", async () => {
    const already = new AbortController();
    already.abort();
    const { transport: t1, calls: c1, timers: tm1 } = setup({ body: "{}" });
    expect((await failure(t1.post(REQ, "getSlot", already.signal))).kind).toBe("aborted");
    expect(c1).toHaveLength(0);
    expect(tm1.pending()).toBe(0);

    const mid = new AbortController();
    const { transport: t2, timers: tm2 } = setup(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const pending = failure(t2.post(REQ, "getSlot", mid.signal));
    mid.abort();
    expect((await pending).kind).toBe("aborted");
    expect(tm2.pending()).toBe(0);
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

  describe("fallbackUrl failover", () => {
    const FALLBACK = "https://fallback.test/?api-key=BACKUP-SECRET";
    const FALLBACK_KEY = `POST ${FALLBACK}`;

    function setupFailover(
      primary: Parameters<typeof fixtureFetch>[0][string],
      fallback: Parameters<typeof fixtureFetch>[0][string],
    ) {
      const clock = fixedClock();
      const timers = fakeTimers(clock);
      const log = captureLog();
      const { fetch, calls } = fixtureFetch({
        [KEY]: primary,
        [FALLBACK_KEY]: fallback,
      });
      const transport = createTransport({
        url: testUrl(),
        fallbackUrl: testUrl(FALLBACK),
        fetch,
        clock,
        timers,
        log,
        timeoutMs: 5_000,
      });
      return { transport, timers, log, calls };
    }

    it("fails over transparently on primary HTTP 429, 5xx, network error, and JSON-RPC -32429", async () => {
      const ok = { json: { jsonrpc: "2.0", id: 1, result: 42 } };

      for (const primary of [
        { status: 429, body: "rate limited" },
        { status: 503, body: "service unavailable" },
        () => {
          throw new Error("ECONNRESET");
        },
        { json: { jsonrpc: "2.0", id: 1, error: { code: -32429, message: "max usage" } } },
      ]) {
        const { transport, log, calls } = setupFailover(primary, ok);
        const body = await transport.post(REQ, "getSlot");
        expect(resultOf(body, "getSlot")).toBe(42);
        expect(calls).toHaveLength(2);
        expect(log.entries.at(-1)?.fields).toMatchObject({
          host: "https://fallback.test",
          endpoint: "getSlot",
          outcome: "ok",
        });
        expect(JSON.stringify(log.entries)).not.toContain("SECRET");
      }
    });

    it("fails over on primary timeout without leaking timers", async () => {
      const { transport, timers, calls } = setupFailover(
        (request) =>
          new Promise<Response>((_resolve, reject) => {
            request.signal.addEventListener("abort", () => reject(new Error("aborted")));
          }),
        { json: { jsonrpc: "2.0", id: 1, result: 99 } },
      );
      const pending = transport.post(REQ, "getSlot");
      timers.tick(5_000);
      expect(resultOf(await pending, "getSlot")).toBe(99);
      expect(calls).toHaveLength(2);
      expect(timers.pending()).toBe(0);
    });

    it("does not fail over on HTTP 400, bad_response, or caller abort", async () => {
      const ok = { json: { jsonrpc: "2.0", id: 1, result: 1 } };

      const badReq = setupFailover({ status: 400, body: "bad request" }, ok);
      expect((await failure(badReq.transport.post(REQ, "getSlot"))).status).toBe(400);
      expect(badReq.calls).toHaveLength(1);

      const badJson = setupFailover({ body: "<html>" }, ok);
      expect((await failure(badJson.transport.post(REQ, "getSlot"))).kind).toBe("bad_response");
      expect(badJson.calls).toHaveLength(1);

      const aborted = new AbortController();
      aborted.abort();
      const cancelled = setupFailover({ status: 429, body: "rate limited" }, ok);
      expect((await failure(cancelled.transport.post(REQ, "getSlot", aborted.signal))).kind).toBe(
        "aborted",
      );
      expect(cancelled.calls).toHaveLength(0);
    });

    it("throws fallback error when both primary and fallback fail, never leaking keys", async () => {
      const { transport, log, calls } = setupFailover(
        { status: 429, body: "primary limit" },
        { status: 502, body: "fallback down" },
      );
      const err = await failure(transport.post(REQ, "getSlot"));
      expect([err.kind, err.status]).toEqual(["unreachable", 502]);
      expect(calls).toHaveLength(2);
      expect(err.message).not.toContain("SECRET");
      expect(JSON.stringify(log.entries)).not.toContain("SECRET");
    });
  });
});
