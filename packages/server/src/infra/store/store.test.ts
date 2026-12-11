import {
  appendFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  centiBps,
  mint,
  priceE18,
  raw,
  type UnixMs,
  unixMs,
  usdE18,
  wallet,
} from "@upb/core/model/amount";
import type { ReferenceEvidence } from "@upb/core/model/report";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoredOrder } from "../../apis";
import { atomicWriteFile, bigintReplacer, bigintReviver } from "./codec";
import { createDurableOrderStore, DURABLE_ORDER_TTL_MS } from "./durable-orders";
import { createDurableRateLimiter } from "./durable-rate-limit";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

function sampleOrder(id: string, at: UnixMs): StoredOrder {
  return {
    id,
    state: "built",
    taker: TAKER,
    offer: {
      id: "jupiter:route-1",
      provider: "jupiter",
      sell: { mint: SOL, raw: raw(1_000_000_000n) },
      out: { mint: USDC, raw: raw(150_000_000n) },
      floor: { raw: raw(149_250_000n), enforcedBy: "lighthouse" },
      fees: [],
      net: { gross: raw(150_000_000n), fees: null, net: null, conversion: [] },
      vsMarket: { costCentiBps: null, reason: "no_reference", gateKnown: false },
      route: { hops: [] },
      providerImpactPct: null,
      quotedAt: at,
      expiresAt: unixMs(at + 10_000),
    },
    terms: {
      sell: { mint: SOL, raw: raw(1_000_000_000n) },
      minOut: { mint: USDC, raw: raw(149_250_000n) },
      expectedOut: { mint: USDC, raw: raw(150_000_000n) },
      fees: [],
    },
    checks: [],
    message: Uint8Array.of(0x80, 1, 2, 3, 4, 5),
    lastValidBlockHeight: 9_007_199_254_740_995n,
    createdAt: at,
    expiresAt: unixMs(at + 45_000),
    signature: null,
    signedWire: null,
    submittedAt: null,
    settledAt: null,
    failure: null,
    stages: {
      quoteMarket: null,
      quoted: raw(150_000_000n),
      builtMin: raw(149_250_000n),
      simulated: null,
    },
    receipt: null,
  };
}

describe("durable stores", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "upb-store-test-"));
  });

  afterEach(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
    dir = "";
  });

  it("persists orders, transitions, Uint8Array bytes, and >2^53 bigints across restart", async () => {
    const walPath = join(dir, "orders.jsonl");
    const clock = fixedClock();
    const store1 = createDurableOrderStore(walPath, { clock });

    const order = sampleOrder("o_restart_1", clock.now());
    store1.put(order);
    const wire = Uint8Array.of(1, 9, 8, 7, 6);
    const claim = store1.claimSubmit("o_restart_1", clock.now(), "sig-abc-1", wire);
    expect(claim.ok).toBe(true);
    const updated = store1.update("o_restart_1", (o) => ({
      ...o,
      state: "submitted",
      submittedAt: clock.now(),
    }));
    expect(updated?.state).toBe("submitted");
    await store1.flush();

    // Simulate process restart by reopening the same WAL file.
    const store2 = createDurableOrderStore(walPath, { clock });
    const loaded = store2.get("o_restart_1");
    expect(loaded).not.toBeNull();
    expect(loaded?.state).toBe("submitted");
    expect(loaded?.signature).toBe("sig-abc-1");
    expect(loaded?.lastValidBlockHeight).toBe(9_007_199_254_740_995n);
    expect(loaded?.terms.sell.raw).toBe(raw(1_000_000_000n));
    expect(loaded?.message).toEqual(Uint8Array.of(0x80, 1, 2, 3, 4, 5));
    expect(loaded?.signedWire).toEqual(Uint8Array.of(1, 9, 8, 7, 6));
    expect(store2.findBySignature("sig-abc-1")?.id).toBe("o_restart_1");
    expect(store2.inFlight().map((o) => o.id)).toEqual(["o_restart_1"]);
    await store2.close();
  });

  it("recovers cleanly from corrupt trailing WAL lines", async () => {
    const walPath = join(dir, "orders-corrupt.jsonl");
    const clock = fixedClock();
    const log = captureLog();
    const store1 = createDurableOrderStore(walPath, { clock });

    store1.put(sampleOrder("o_good_1", clock.now()));
    store1.put(sampleOrder("o_good_2", clock.now()));
    await store1.flush();

    // Simulate a crash leaving a half-written JSON line and an invalid schema line.
    appendFileSync(walPath, '{"op":"upsert","order":{"id":"o_trunc"\n{"op":"bad"}\n', "utf8");

    const store2 = createDurableOrderStore(walPath, { clock, log });
    expect(store2.get("o_good_1")).not.toBeNull();
    expect(store2.get("o_good_2")).not.toBeNull();
    expect(store2.stats().corruptedLinesSkipped).toBe(2);
    expect(log.entries.some((e) => e.event === "order.wal_corrupt_line")).toBe(true);
    await store2.close();
  });

  it("strips CoinGecko market values before disk while preserving ReferenceEvidence", async () => {
    const walPath = join(dir, "orders-cg.jsonl");
    const clock = fixedClock();
    const at = clock.now();
    const evidence: ReferenceEvidence = {
      method: "pair_1s",
      pools: ["pool_sol_usdc_1"],
      tokenParam: [SOL],
      timeframe: "second",
      lastCandleStart: unixMs(at - 1_000),
      window: { from: unixMs(at - 5_000), to: at },
      distinctPrices: 4,
      steppedBackFrom: null,
    };
    const cgPrice = {
      value: { value: priceE18(152_430_000_000_000_000_000n), base: SOL, quote: "usd" as const },
      source: { id: "coingecko" as const, endpoint: "simple/token_price" },
      observedAt: at,
      fetchedAt: at,
    };
    const gtPrice = {
      value: { value: priceE18(152_440_000_000_000_000_000n), base: SOL, quote: USDC },
      source: { id: "geckoterminal" as const, endpoint: "GT pool OHLCV second" },
      observedAt: at,
      fetchedAt: at,
    };

    const order = sampleOrder("o_cg_1", at);
    order.offer.net.conversion = [cgPrice];
    order.offer.vsMarket = { costCentiBps: centiBps(420n), reason: null, gateKnown: true };
    order.stages.quoteMarket = cgPrice;
    order.receipt = {
      orderId: "o_cg_1",
      row: {
        signature: "sig-cg-1",
        slot: 300_000_001n,
        blockTime: at,
        wallet: TAKER,
        via: "upb",
        sell: {
          mint: SOL,
          raw: raw(1_000_000_000n),
          decimals: 9,
          program: "spl-token",
          symbol: "SOL",
        },
        buy: {
          mint: USDC,
          raw: raw(150_000_000n),
          decimals: 6,
          program: "spl-token",
          symbol: "USDC",
        },
        venue: { programs: ["JUP6"], label: "Jupiter" },
        stages: {
          quoteMarket: cgPrice,
          quoted: raw(150_000_000n),
          builtMin: raw(149_250_000n),
          simulated: raw(150_000_000n),
          landed: raw(150_000_000n),
        },
        fees: [],
        landedNet: raw(150_000_000n),
        reference: {
          price: gtPrice,
          ageUpperS: 2,
          bandCentiBps: centiBps(15n),
          evidence,
          buyUsd: cgPrice,
        },
        unpricedReason: null,
        cost: {
          marketOut: raw(152_440_000n),
          vsMarketCentiBps: centiBps(1600n),
          costUsd: usdE18(2_440_000_000_000_000_000n),
          feesUsd: usdE18(10_000_000_000_000_000n),
          lowerBoundCentiBps: centiBps(1585n),
          class: "cost",
        },
        flags: [],
      },
    };

    const store1 = createDurableOrderStore(walPath, { clock });
    store1.put(order);
    await store1.flush();

    const diskText = readFileSync(walPath, "utf8");
    // No CoinGecko/GeckoTerminal price figures or derived cost values may appear on disk.
    expect(diskText).not.toContain("152430000000000000000");
    expect(diskText).not.toContain("152440000000000000000");
    expect(diskText).not.toContain("2440000000000000000");
    expect(diskText).not.toContain("simple/token_price");
    expect(diskText).not.toContain("GT pool OHLCV second");
    // ReferenceEvidence identifiers must remain persisted so the reference can be refetched.
    expect(diskText).toContain("pool_sol_usdc_1");

    const store2 = createDurableOrderStore(walPath, { clock });
    const reloaded = store2.get("o_cg_1");
    expect(reloaded?.stages.quoteMarket).toBeNull();
    expect(reloaded?.offer.net.conversion).toEqual([]);
    expect(reloaded?.receipt?.row.reference).toBeNull();
    expect(reloaded?.receipt?.row.unpricedReason).toBe("pending");
    expect(reloaded?.receipt?.row.cost.costUsd).toBeNull();
    expect(store2.getReferenceEvidence("o_cg_1")).toEqual(evidence);
    await store2.close();
  });

  it("compacts atomically without leaving temp files and enforces OrderStore invariants", async () => {
    const walPath = join(dir, "orders-compact.jsonl");
    const clock = fixedClock();
    const store = createDurableOrderStore(walPath, {
      clock,
      maxEntries: 2,
      compactAfterWrites: 4,
    });

    store.put(sampleOrder("o_1", clock.now()));
    expect(() => store.put(sampleOrder("o_1", clock.now()))).toThrow();
    expect(store.claimSubmit("o_1", clock.now(), "sig-1", Uint8Array.of(1, 2)).ok).toBe(true);
    expect(store.claimSubmit("o_1", clock.now(), "sig-1", Uint8Array.of(1, 2))).toMatchObject({
      ok: false,
      reason: "state",
    });
    expect(() => store.update("o_1", (o) => ({ ...o, signature: "sig-other" }))).toThrow();

    store.put(sampleOrder("o_2", clock.now()));
    store.put(sampleOrder("o_3", clock.now()));
    await store.compact();

    // In-flight o_1 was protected; o_2 was evicted; o_3 kept.
    expect(store.get("o_1")).not.toBeNull();
    expect(store.get("o_2")).toBeNull();
    expect(store.get("o_3")).not.toBeNull();

    const files = readdirSync(dir);
    expect(files).toEqual(["orders-compact.jsonl"]);
    const lines = readFileSync(walPath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);

    // 24h TTL drops expired orders on read and replay.
    clock.advance(DURABLE_ORDER_TTL_MS);
    expect(store.get("o_1")).toBeNull();
    await store.close();
  });

  it("supports standalone bigint replacer/reviver and atomicWriteFile", async () => {
    const file = join(dir, "nested", "atomic.json");
    const rawJson = JSON.stringify({ amount: 123_456_789_012_345_678_901n }, bigintReplacer);
    await atomicWriteFile(file, rawJson);
    const parsed = JSON.parse(readFileSync(file, "utf8"), bigintReviver) as { amount: bigint };
    expect(parsed.amount).toBe(123_456_789_012_345_678_901n);
    expect(readdirSync(join(dir, "nested"))).toEqual(["atomic.json"]);
  });

  it("persists sliding-window rate limits across restarts and prunes expired hits", async () => {
    const statePath = join(dir, "rate-limit.json");
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const limit = { perMinute: 6, burst: 2 };

    const rl1 = createDurableRateLimiter(statePath, {
      clock,
      timers,
      flushIntervalMs: 1_000,
    });
    rl1.start();

    expect(rl1.take("ip-1", limit, "orders")).toMatchObject({ ok: true, remaining: 1 });
    expect(rl1.take("ip-1", limit, "orders")).toMatchObject({ ok: true, remaining: 0 });
    expect(rl1.take("ip-1", limit, "orders")).toMatchObject({ ok: false, remaining: 0 });

    // Trigger periodic flush on virtual time without real sleeps.
    timers.tick(1_000);
    await rl1.stop();
    expect(readdirSync(dir)).toEqual(["rate-limit.json"]);

    // Reopen after simulated restart: client is still rate-limited.
    const rl2 = createDurableRateLimiter(statePath, { clock });
    expect(rl2.size("orders")).toBe(1);
    expect(rl2.take("ip-1", limit, "orders").ok).toBe(false);

    // Advance past sliding window (burst 2 at 6/min => 20s window): hits expire and prune.
    clock.advance(20_000);
    expect(rl2.prune()).toBe(1);
    expect(rl2.size()).toBe(0);
    expect(rl2.take("ip-1", limit, "orders")).toMatchObject({ ok: true, remaining: 1 });
    await rl2.stop();

    // Corrupt snapshot recovers cleanly without throwing.
    writeFileSync(statePath, "{corrupt json", "utf8");
    const log = captureLog();
    const rl3 = createDurableRateLimiter(statePath, { clock, log });
    expect(rl3.size()).toBe(0);
    expect(log.entries.some((e) => e.event === "http.rate_limit_snapshot_corrupt")).toBe(true);
  });
});
