import { describe, expect, it } from "vitest";
import { memoryCache } from "./cache";
import { fixedClock } from "./clock";
import { fixtureFetch } from "./fetch";
import { checkFixtureName, loadFixture } from "./fixtures";
import { testKeypair } from "./keys";
import { captureLog } from "./log";
import { fakeRpc } from "./rpc";
import { fakeTimers } from "./timers";

describe("fixedClock", () => {
  it("moves only when told", () => {
    const clock = fixedClock(1_000);
    expect(clock.now()).toBe(1_000);
    expect(clock.advance(500)).toBe(1_500);
    expect(clock.now()).toBe(1_500);
    expect(() => clock.advance(-2_000)).toThrow(RangeError);
  });
});

describe("fakeTimers", () => {
  it("fires due timers in time order and advances the clock with them", () => {
    const clock = fixedClock(0);
    const timers = fakeTimers(clock);
    const seen: string[] = [];
    timers.setTimeout(() => seen.push(`b@${clock.now()}`), 20);
    timers.setTimeout(() => seen.push(`a@${clock.now()}`), 10);
    const every = timers.setInterval(() => seen.push(`i@${clock.now()}`), 15);
    timers.tick(31);
    expect(seen).toEqual(["a@10", "i@15", "b@20", "i@30"]);
    expect(clock.now()).toBe(31);
    timers.clearInterval(every);
    timers.tick(100);
    expect(seen).toHaveLength(4);
    expect(timers.pending()).toBe(0);
  });
});

describe("fixtureFetch", () => {
  it("answers matched requests and records them", async () => {
    const { fetch, calls } = fixtureFetch({
      "GET https://api.example.com/a?x=1": { json: { ok: true } },
      "POST https://api.example.com/b": () => ({ status: 429, headers: { "retry-after": "3" } }),
    });
    const a = await fetch("https://api.example.com/a?x=1");
    expect(await a.json()).toEqual({ ok: true });
    const b = await fetch("https://api.example.com/b", { method: "POST", body: "{}" });
    expect(b.status).toBe(429);
    expect(b.headers.get("retry-after")).toBe("3");
    expect(calls.map((call) => call.key)).toEqual([
      "GET https://api.example.com/a?x=1",
      "POST https://api.example.com/b",
    ]);
  });

  it("rejects any unmatched request, including a different query", async () => {
    const { fetch } = fixtureFetch({ "GET https://api.example.com/a?x=1": { json: {} } });
    await expect(fetch("https://api.example.com/a?x=2")).rejects.toThrow(/unmatched/);
    await expect(fetch("https://elsewhere.example.com/")).rejects.toThrow(/unmatched/);
  });
});

describe("fakeRpc", () => {
  it("answers single and batched JSON-RPC calls and records them", async () => {
    const rpc = fakeRpc({
      getBlockHeight: () => 123,
      getBalance: () => {
        throw { code: -32602, message: "bad params" };
      },
    });
    const post = (body: unknown) =>
      rpc.fetch("https://rpc.test/", { method: "POST", body: JSON.stringify(body) });
    const single = await (await post({ jsonrpc: "2.0", id: 1, method: "getBlockHeight" })).json();
    expect(single).toEqual({ jsonrpc: "2.0", id: 1, result: 123 });
    const batch = await (
      await post([
        { jsonrpc: "2.0", id: 2, method: "getBlockHeight", params: [] },
        { jsonrpc: "2.0", id: 3, method: "getBalance", params: ["x"] },
      ])
    ).json();
    expect(batch).toEqual([
      { jsonrpc: "2.0", id: 2, result: 123 },
      { jsonrpc: "2.0", id: 3, error: { code: -32602, message: "bad params" } },
    ]);
    expect(rpc.calls.map((call) => call.method)).toEqual([
      "getBlockHeight",
      "getBlockHeight",
      "getBalance",
    ]);
    await expect(post({ jsonrpc: "2.0", id: 4, method: "sendTransaction" })).rejects.toThrow(
      /unexpected method/,
    );
  });
});

describe("captureLog and memoryCache", () => {
  it("records log events silently", () => {
    const log = captureLog();
    log.info("upstream.call", { host: "api.example.com", status: 200 });
    log.warn("budget.low");
    expect(log.events()).toEqual(["upstream.call", "budget.low"]);
    expect(log.events("warn")).toEqual(["budget.low"]);
    log.clear();
    expect(log.entries).toHaveLength(0);
  });

  it("expires entries on the injected clock", () => {
    const clock = fixedClock(0);
    const cache = memoryCache<number>(clock);
    cache.set("a", 1, 100);
    expect(cache.get("a")).toBe(1);
    clock.advance(100);
    expect(cache.get("a")).toBeUndefined();
  });
});

describe("fixtures", () => {
  it("enforces the provenance suffix", () => {
    expect(() => checkFixtureName("jupiter-build.docs.json")).not.toThrow();
    expect(() => checkFixtureName("raptor-quote.capture-2026-12-10.json")).not.toThrow();
    expect(() => checkFixtureName("swap.constructed.json")).not.toThrow();
    expect(() => checkFixtureName("swap.json")).toThrow(/must end/);
    expect(() => checkFixtureName("geckoterminal-ohlcv.capture-2026-12-10.json")).toThrow(/never/);
    expect(() => checkFixtureName("../x.docs.json")).toThrow(/no paths/);
  });

  it("loads a fixture next to the test", () => {
    const dir = new URL("./fixtures/", import.meta.url);
    expect(loadFixture(dir, "example.constructed.json")).toEqual({ hello: "fixture" });
  });
});

describe("testKeypair", () => {
  it("is deterministic and signs verifiably", () => {
    const a = testKeypair();
    const b = testKeypair();
    expect(a.wallet).toBe(b.wallet);
    expect(a.publicKey).toHaveLength(32);
    const message = new TextEncoder().encode("message bytes");
    const signature = a.sign(message);
    expect(signature).toHaveLength(64);
    expect(a.verify(message, signature)).toBe(true);
    expect(a.verify(new TextEncoder().encode("other bytes"), signature)).toBe(false);
    expect(testKeypair(8).wallet).not.toBe(a.wallet);
  });
});
