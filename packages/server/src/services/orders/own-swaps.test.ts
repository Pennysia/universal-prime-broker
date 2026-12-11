import type { ParsedSwap } from "@upb/core/fill-row";
import { raw, unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { OWN_SWAP_LOOKBACK_MS, OWN_SWAP_SCAN_CAP, ownSwapsBefore } from "./own-swaps";
import { SOL, USDC } from "./testing";
import { landedOrder } from "./testing-order";
import { DELIVERED } from "./testing-world";

const KEYS = testKeypair();

function swapOf(signature: string, slot: bigint, blockTime: number): ParsedSwap {
  return {
    signature,
    slot,
    blockTime: unixMs(blockTime),
    wallet: KEYS.wallet,
    sell: { mint: SOL, raw: raw(1_000_000_000n), decimals: 9, program: "spl-token", symbol: "SOL" },
    buy: { mint: USDC, raw: raw(DELIVERED), decimals: 6, program: "spl-token", symbol: "USDC" },
    venue: { programs: [], label: "Test" },
    fees: [],
    anomalous: false,
  };
}

describe("ownSwapsBefore", () => {
  it("returns null without fetching any transactions when scan hits cap", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx?.blockTime == null) throw new Error("no tx");
    const at = tx.blockTime;
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      ...Array.from({ length: OWN_SWAP_SCAN_CAP }, (_, i) => ({
        signature: `busy-${i}`,
        slot: tx.slot - BigInt(i + 1),
        blockTime: unixMs(at - 1_000 - i * 1_000),
        failed: false,
      })),
    ];
    chain.calls.length = 0;

    const result = await ownSwapsBefore(chain, swapOf(tx.signature, tx.slot, at));
    expect(result).toBeNull();
    expect(chain.count("getTransactions")).toBe(0);
  });

  it("returns null without fetching any transactions when failed txs exhaust pages", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx?.blockTime == null) throw new Error("no tx");
    const at = tx.blockTime;
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      ...Array.from({ length: OWN_SWAP_SCAN_CAP * 5 }, (_, i) => ({
        signature: `failed-${i}`,
        slot: tx.slot - BigInt(i + 1),
        blockTime: unixMs(at - 1_000),
        failed: true,
      })),
    ];
    chain.calls.length = 0;

    const result = await ownSwapsBefore(chain, swapOf(tx.signature, tx.slot, at));
    expect(result).toBeNull();
    expect(chain.count("getTransactions")).toBe(0);
  });

  it("returns [] without calling getTransactions when no signatures fall in the window", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx?.blockTime == null) throw new Error("no tx");
    const at = tx.blockTime;
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      {
        signature: "too-old",
        slot: tx.slot - 9_000n,
        blockTime: unixMs(at - OWN_SWAP_LOOKBACK_MS - 1_000),
        failed: false,
      },
    ];
    chain.calls.length = 0;

    const result = await ownSwapsBefore(chain, swapOf(tx.signature, tx.slot, at));
    expect(result).toEqual([]);
    expect(chain.count("getTransactions")).toBe(0);
  });

  it("isolates amount_unsafe transactions inside a batch and keeps healthy own swaps", async () => {
    const clock = fixedClock();
    const { order, chain } = await landedOrder(KEYS, clock);
    const tx = chain.landed.get(order.signature ?? "");
    if (tx?.blockTime == null) throw new Error("no tx");
    const at = tx.blockTime;
    const earlierAt = unixMs(at - 60_000);
    chain.landed.set("earlier-ok", {
      ...tx,
      signature: "earlier-ok",
      slot: tx.slot - 10n,
      blockTime: earlierAt,
    });
    chain.history = [
      { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
      { signature: "unsafe-tx", slot: tx.slot - 5n, blockTime: unixMs(at - 30_000), failed: false },
      { signature: "earlier-ok", slot: tx.slot - 10n, blockTime: earlierAt, failed: false },
    ];
    const baseGet = chain.getTransactions.bind(chain);
    const rpc = {
      getSignaturesForAddress: chain.getSignaturesForAddress.bind(chain),
      getTransactions: async (sigs: readonly string[]) => {
        if (sigs.includes("unsafe-tx")) {
          throw new ApiError("upstream_unavailable", "unsafe", { reason: "amount_unsafe" });
        }
        return baseGet(sigs);
      },
    };

    const result = await ownSwapsBefore(rpc, swapOf(tx.signature, tx.slot, at));
    expect(result).toEqual([{ signature: "earlier-ok", blockTime: earlierAt, mints: [SOL, USDC] }]);
  });
});
