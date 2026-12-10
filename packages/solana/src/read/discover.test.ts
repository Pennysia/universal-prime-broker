import { address } from "@solana/kit";
import { unixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { fixedClock } from "@upb/testkit/clock";
import { loadFixture } from "@upb/testkit/fixtures";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { getSignaturesForAddress } from "../rpc/signatures";
import { testCaller } from "../rpc/test-helpers";
import { getTransactions } from "../rpc/transactions";
import { type DiscoverEvent, discoverSwaps } from "./discover";

const DIR = new URL("../rpc/fixtures/", import.meta.url);
type Answer = {
  result: {
    blockTime: number;
    transaction: { signatures: string[]; message: { accountKeys: { pubkey: string }[] } };
  };
};
const BUY = loadFixture(DIR, "tx-jupiter-buy-v0.capture-2026-12-11.json") as Answer;
const SELL = loadFixture(DIR, "tx-router-sell-v1.capture-2026-12-11.json") as Answer;
const sig = (a: Answer) => a.result.transaction.signatures[0] ?? "";
const WALLET = address(BUY.result.transaction.message.accountKeys[0]?.pubkey ?? "");
const T = BUY.result.blockTime;

const HISTORY = [
  { signature: sig(SELL), blockTime: T + 30, err: null },
  { signature: sig(BUY), blockTime: T + 20, err: null },
  { signature: "missing", blockTime: T + 10, err: null },
  { signature: "failed", blockTime: T + 5, err: { InstructionError: [0, { Custom: 1 }] } },
  { signature: "old", blockTime: T - 1_000, err: null },
].map((row, i) => ({ ...row, slot: 100 - i, memo: null, confirmationStatus: "finalized" }));

function setup() {
  const rpc = fakeRpc({
    getSignaturesForAddress: ([, config]) => {
      const { limit, before } = config as { limit: number; before?: string };
      const start = before === undefined ? 0 : HISTORY.findIndex((r) => r.signature === before) + 1;
      return HISTORY.slice(start, start + limit);
    },
    getTransaction: ([s]) => (s === sig(BUY) ? BUY.result : s === sig(SELL) ? SELL.result : null),
  });
  const clock = fixedClock();
  const caller = testCaller(rpc.fetch, { clock, timers: fakeTimers(clock), log: captureLog() });
  const read = {
    getSignaturesForAddress: (a: typeof WALLET, o: { limit: number; before?: string }) =>
      getSignaturesForAddress(caller, a, o),
    getTransactions: (s: readonly string[]) => getTransactions(caller, s),
  };
  return { rpc, read };
}

const window = { from: unixMs(T * 1000), to: unixMs((T + 60) * 1000) };

describe("discoverSwaps", () => {
  it("reads the window, parses each transaction and accounts for every signature", async () => {
    const { read, rpc } = setup();
    const events: DiscoverEvent[] = [];
    const found = await discoverSwaps(read, { wallet: WALLET, cap: 200, ...window }, (e) =>
      events.push(e),
    );
    expect(found.swaps.map((s) => [s.swap.signature, s.venue.label])).toEqual([
      [sig(BUY), "Jupiter"],
    ]);
    expect(found.swaps[0]?.candidates.length).toBeGreaterThan(0);
    expect(found).toMatchObject({
      scanned: 4,
      skipped: { failed_tx: 1, not_signer: 1 },
      missing: 1,
      complete: true,
    });
    expect(events.map((e) => e.kind)).toEqual(["signatures", "transactions", "skip", "swap"]);
    expect(events[0]).toEqual({ kind: "signatures", scanned: 4, failed: 1, candidates: 3 });
    expect(events[1]).toEqual({ kind: "transactions", fetched: 3, total: 3 });
    expect(rpc.calls.filter((c) => c.method === "getTransaction")).toHaveLength(3);
  });

  it("respects the cap and says the scan is incomplete", async () => {
    const { read, rpc } = setup();
    const found = await discoverSwaps(read, { wallet: WALLET, cap: 1, ...window });
    expect(found).toMatchObject({ scanned: 1, complete: false, skipped: { not_signer: 1 } });
    expect(rpc.calls.filter((c) => c.method === "getTransaction")).toHaveLength(1);
  });

  it("isolates a transaction whose amounts cannot be read exactly", async () => {
    const { read } = setup();
    const unsafe = {
      ...read,
      getTransactions: async (s: readonly string[]) => {
        if (s.includes(sig(SELL))) {
          throw new ApiError("upstream_unavailable", "x", {
            reason: "amount_unsafe",
          });
        }
        return read.getTransactions(s);
      },
    };
    const found = await discoverSwaps(unsafe, { wallet: WALLET, cap: 200, ...window });
    expect(found.skipped).toEqual({ failed_tx: 1, amount_unsafe: 1 });
    expect(found.swaps).toHaveLength(1);
  });
});
