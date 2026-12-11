import { ApiError } from "@upb/core/model/errors";
import type { FetchFn } from "@upb/core/model/runtime";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCaller } from "./batch";
import { createPacer, PUBLIC_RPC_LIMITS } from "./pace";
import { testUrl } from "./test-helpers";
import { createTransport, isAlreadyProcessed } from "./transport";

function caller(fetch: FetchFn) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const transport = createTransport({ url: testUrl(), fetch, clock, timers, log: captureLog() });
  return { caller: createCaller({ transport, pacer: createPacer({ clock, timers }) }), clock };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

describe("createCaller", () => {
  it("splits into batches of 10, keeps order and counts every item", async () => {
    const rpc = fakeRpc({ getBalance: ([n]) => n });
    const { caller: c } = caller(rpc.fetch);
    const params = Array.from({ length: 23 }, (_, i) => [i]);
    const items = await c.batch("getBalance", params);
    expect(items.map((item) => (item.ok ? item.result : null))).toEqual(params.map(([n]) => n));
    expect(c.counters()).toEqual({ calls: 23, rateLimited: 0, errors: 0 });
  });

  it("cuts batches to the method's own limit", async () => {
    const sizes: number[] = [];
    const fetch: FetchFn = async (input, init) => {
      const body = (await new Request(input, init).json()) as { id: number; params: number[] }[];
      sizes.push(body.length);
      return json(body.map((req) => ({ jsonrpc: "2.0", id: req.id, result: req.params[0] })));
    };
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const transport = createTransport({ url: testUrl(), fetch, clock, timers, log: captureLog() });
    const pacer = createPacer({
      clock,
      timers,
      limits: { ...PUBLIC_RPC_LIMITS, methods: { getTransaction: 4 } },
    });
    const c = createCaller({ transport, pacer });
    const pending = c.batch(
      "getTransaction",
      Array.from({ length: 6 }, (_, i) => [i]),
    );
    for (let t = 0; t < 12_000; t += 1_000) {
      await new Promise((resolve) => setImmediate(resolve));
      timers.tick(1_000);
    }
    expect((await pending).length).toBe(6);
    expect(sizes).toEqual([4, 2]);
  });

  it("returns a per-item error and matches answers by id, not position", async () => {
    const fetch: FetchFn = async (input, init) => {
      const body = (await new Request(input, init).json()) as { id: number; params: number[] }[];
      const answers = body.map((req) =>
        req.params[0] === 1
          ? { jsonrpc: "2.0", id: req.id, error: { code: -32009, message: "slot skipped" } }
          : { jsonrpc: "2.0", id: req.id, result: (req.params[0] ?? 0) * 10 },
      );
      return json(answers.reverse().filter((a) => a.id !== body[3]?.id));
    };
    const { caller: c } = caller(fetch);
    const items = await c.batch("getBlockTime", [[0], [1], [2], [3]]);
    expect(items[0]).toEqual({ ok: true, result: 0 });
    expect(items[2]).toEqual({ ok: true, result: 20 });
    for (const i of [1, 3]) {
      const item = items[i];
      expect(item?.ok).toBe(false);
      if (item?.ok === false) expect(item.error.code).toBe("upstream_unavailable");
    }
    if (items[1]?.ok === false) expect(items[1].error.detail).toMatchObject({ code: -32009 });
    expect(c.counters()).toEqual({ calls: 4, rateLimited: 0, errors: 2 });
  });

  it("fails the whole batch on a 429 and backs off without calling again", async () => {
    let posts = 0;
    const fetch: FetchFn = async () => {
      posts += 1;
      return new Response("slow down", { status: 429 });
    };
    const { caller: c, clock } = caller(fetch);
    const first = await c.batch("getTransaction", [["a"], ["b"]]).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(ApiError);
    expect((first as ApiError).code).toBe("upstream_unavailable");
    expect((first as ApiError).detail).toMatchObject({ reason: "rate_limited" });
    const second = await c.call("getSlot", []).catch((e: unknown) => e);
    expect((second as ApiError).detail).toMatchObject({ reason: "backing_off" });
    expect(posts).toBe(1);
    clock.advance(5_000);
    await c.call("getSlot", []).catch(() => null);
    expect(posts).toBe(2);
    expect(c.counters()).toMatchObject({ rateLimited: 2 });
  });

  it("maps a whole-batch error object and a single call's error", async () => {
    const { caller: c } = caller(async () =>
      json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batch disabled" } }),
    );
    await expect(c.batch("getSlot", [[]])).rejects.toMatchObject({
      code: "upstream_unavailable",
      detail: { reason: "rpc_error", code: -32600 },
    });
    const rpc = fakeRpc({
      getSlot: () => {
        throw { code: -32005, message: "node is behind" };
      },
    });
    await expect(caller(rpc.fetch).caller.call("getSlot", [])).rejects.toMatchObject({
      code: "upstream_unavailable",
      message: "Solana RPC is unavailable",
    });
  });

  it("preserves alreadyProcessed on ApiError.detail without leaking node error text", async () => {
    const rpc = fakeRpc({
      sendTransaction: () => {
        throw {
          code: -32002,
          message: "This transaction has already been processed",
          data: { err: "AlreadyProcessed" },
        };
      },
    });
    const error = await caller(rpc.fetch)
      .caller.call("sendTransaction", ["wire"])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: "upstream_unavailable",
      message: "Solana RPC is unavailable",
      detail: {
        method: "sendTransaction",
        reason: "rpc_error",
        code: -32002,
        alreadyProcessed: true,
      },
    });
    expect(isAlreadyProcessed(error)).toBe(true);
    expect((error as ApiError).message).not.toContain("processed");

    const other = fakeRpc({
      sendTransaction: () => {
        throw { code: -32002, message: "Blockhash not found" };
      },
    });
    const otherErr = await caller(other.fetch)
      .caller.call("sendTransaction", ["wire"])
      .catch((e: unknown) => e);
    expect(otherErr).toBeInstanceOf(ApiError);
    expect(isAlreadyProcessed(otherErr)).toBe(false);
    expect((otherErr as ApiError).detail).toEqual({
      method: "sendTransaction",
      reason: "rpc_error",
      code: -32002,
    });
  });
});
