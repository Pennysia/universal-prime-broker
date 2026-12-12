import { getBase58Decoder } from "@solana/kit";
import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { addr } from "../balance/test-helpers";
import { createRpc } from "./client";
import { testUrl } from "./test-helpers";

const BUY = loadFixture(
  new URL("./fixtures/", import.meta.url),
  "tx-jupiter-buy-v0.capture-2026-12-11.json",
) as {
  result: { transaction: { signatures: string[] } };
};
const BUY_SIG = BUY.result.transaction.signatures[0] ?? "";
const SIG = getBase58Decoder().decode(new Uint8Array(64).fill(4));
const WIRE = Uint8Array.from([
  1,
  ...new Uint8Array(64).fill(4),
  0x80,
  1,
  0,
  0,
  1,
  ...new Array(32).fill(1),
  ...new Array(32).fill(2),
  0,
  0,
]);

function setup(
  extra: Parameters<typeof fakeRpc>[0] = {},
  options: { rpcRps?: number | null } = {},
) {
  const rpc = fakeRpc({
    getLatestBlockhash: () => ({
      context: { slot: 5 },
      value: { blockhash: "abc", lastValidBlockHeight: 7 },
    }),
    getBlockHeight: () => 6,
    getSlot: () => 5,
    getMultipleAccounts: ([list]) => ({
      context: { slot: 5 },
      value: (list as string[]).map(() => null),
    }),
    getMinimumBalanceForRentExemption: () => 2_039_280,
    getRecentPrioritizationFees: () => [{ slot: 5, prioritizationFee: 1_000 }],
    simulateTransaction: () => ({
      context: { slot: 5 },
      value: {
        err: null,
        logs: [],
        accounts: null,
        fee: 5_000,
        preBalances: [10],
        postBalances: [5],
        preTokenBalances: [],
        postTokenBalances: [],
        unitsConsumed: 1,
      },
    }),
    sendTransaction: () => SIG,
    getSignatureStatuses: ([list]) => ({
      context: { slot: 5 },
      value: (list as string[]).map(() => null),
    }),
    getSignaturesForAddress: () => [],
    getTransaction: () => BUY.result,
    ...extra,
  });
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const client = createRpc({
    url: testUrl(),
    fetch: rpc.fetch,
    clock,
    timers,
    log: captureLog(),
    ...options,
  });
  return { rpc, client, clock, timers };
}

describe("createRpc", () => {
  it("wires every Rpc method to the node and counts each call", async () => {
    const { client, rpc } = setup();
    expect((await client.getLatestBlockhash()).lastValidBlockHeight).toBe(7n);
    expect(await client.getBlockHeight()).toBe(6n);
    expect(await client.getSlot()).toBe(5n);
    expect(await client.getMultipleAccounts([addr(1), addr(2)])).toEqual([null, null]);
    expect(await client.getMinimumBalanceForRentExemption(165)).toBe(2_039_280n);
    expect(await client.getRecentPrioritizationFees([addr(1)])).toEqual([
      { slot: 5n, microLamportsPerCu: 1_000n },
    ]);
    expect((await client.simulateTransaction(WIRE, [])).balances.fee).toBe(5_000n);
    expect(await client.sendTransaction(WIRE)).toBe(SIG);
    expect(await client.getSignatureStatuses([SIG])).toEqual([null]);
    expect(await client.getSignaturesForAddress(addr(1), { limit: 10 })).toEqual([]);
    expect((await client.getTransactions([BUY_SIG, BUY_SIG])).map((t) => t?.version)).toEqual([
      0, 0,
    ]);
    expect(rpc.calls.map((c) => c.method)).toEqual([
      "getLatestBlockhash",
      "getBlockHeight",
      "getSlot",
      "getMultipleAccounts",
      "getMinimumBalanceForRentExemption",
      "getRecentPrioritizationFees",
      "simulateTransaction",
      "sendTransaction",
      "getSignatureStatuses",
      "getSignaturesForAddress",
      "getTransaction",
      "getTransaction",
    ]);
    expect(client.counters()).toEqual({ calls: 12, rateLimited: 0, errors: 0 });
  });

  it("moves the error and rate-limit counters", async () => {
    const { client } = setup({
      getBlockHeight: () => {
        throw { code: -32005, message: "behind" };
      },
      getSlot: () => {
        throw { code: 429, message: "slow down" };
      },
    });
    await expect(client.getBlockHeight()).rejects.toMatchObject({ code: "upstream_unavailable" });
    await expect(client.getSlot()).rejects.toMatchObject({ detail: { reason: "rate_limited" } });
    expect(client.counters()).toEqual({ calls: 2, rateLimited: 1, errors: 2 });
  });

  it("isolates a background getTransactions 429 from interactive swap and settler calls", async () => {
    const { client, clock } = setup({
      getTransaction: () => {
        throw { code: 429, message: "slow down" };
      },
    });
    await expect(client.getTransactions([BUY_SIG])).rejects.toMatchObject({
      detail: { reason: "rate_limited" },
    });
    // Subsequent background report reads back off immediately.
    await expect(client.getTransactions([BUY_SIG])).rejects.toMatchObject({
      detail: { reason: "backing_off" },
    });
    await expect(client.getSignaturesForAddress(addr(1), { limit: 10 })).rejects.toMatchObject({
      detail: { reason: "backing_off" },
    });
    // Live interactive swap/settler calls are NOT blocked by the background 429.
    expect((await client.getLatestBlockhash()).blockhash).toBe("abc");
    expect((await client.simulateTransaction(WIRE, [])).balances.fee).toBe(5_000n);
    expect(await client.sendTransaction(WIRE)).toBe(SIG);
    expect(await client.getSignatureStatuses([SIG])).toEqual([null]);
    // Background reads resume after the 5 s back-off window.
    clock.advance(5_000);
    expect(await client.getSignaturesForAddress(addr(1), { limit: 10 })).toEqual([]);
  });

  it("scales pacing capacity cleanly when rpcRps is configured", async () => {
    // At rpcRps = 50, overall is 500/10s and perMethod is 250/10s (vs default 80/30).
    const { client, timers } = setup({}, { rpcRps: 50 });
    const calls = Array.from({ length: 40 }, () => client.getSlot());
    const slots = await Promise.all(calls);
    expect(slots).toHaveLength(40);
    expect(timers.pending()).toBe(0);
    expect(() => setup({}, { rpcRps: 0 })).toThrow(RangeError);
  });

  it("forwards fallbackUrl through createRpc on primary HTTP 429", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const seen: string[] = [];
    const client = createRpc({
      url: testUrl("https://primary.test/?api-key=PRIMARY-KEY"),
      fallbackUrl: testUrl("https://backup.test/?api-key=BACKUP-KEY"),
      fetch: async (input) => {
        const target = String(input);
        seen.push(new URL(target).origin);
        if (target.startsWith("https://primary.test/")) {
          return new Response("limit", { status: 429 });
        }
        return new Response('{"jsonrpc":"2.0","id":1,"result":123}', {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      clock,
      timers,
      log: captureLog(),
    });
    expect(await client.getSlot()).toBe(123n);
    expect(seen).toEqual(["https://primary.test", "https://backup.test"]);
    expect(client.counters()).toEqual({ calls: 1, rateLimited: 0, errors: 0 });
  });
});
