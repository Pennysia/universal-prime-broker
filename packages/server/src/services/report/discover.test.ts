import { unixMs, wallet } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { type DiscoverProgress, discoverReport } from "./discover";
import {
  mintOf,
  OTHER,
  rawSwapTx,
  SOL,
  signatureOf,
  signatureRow,
  testRpc,
  USDC,
  WALLET,
} from "./testing";

const T = 1_796_900_000;
const sig = signatureOf;

/** The wallet's history, newest first: mixed swaps, skips and gaps. */
const TXS = [
  { n: 1, at: T + 50, sell: { mint: SOL, raw: 1_000_000_000n }, buy: { mint: USDC, raw: 150n } },
  { n: 2, at: T + 40, sell: { mint: USDC, raw: 20_000_000n }, buy: { mint: SOL, raw: 1_000n } },
  { n: 3, at: T + 30, sell: { mint: USDC, raw: 5_000_000n }, buy: { mint: mintOf(7), raw: 9n } },
  { n: 4, at: T + 25, failed: true, sell: null, buy: null },
  { n: 5, at: T + 20, payer: OTHER, sell: { mint: USDC, raw: 1n }, buy: { mint: SOL, raw: 1n } },
  { n: 6, at: T + 15, sell: { mint: USDC, raw: 7n }, buy: null },
  { n: 7, at: T + 12, sell: null, buy: null },
  { n: 8, at: T + 10, missing: true, sell: null, buy: null },
  { n: 9, at: T + 5, txTime: null, sell: { mint: SOL, raw: 5n }, buy: { mint: USDC, raw: 5n } },
  { n: 10, at: T - 1_000, sell: { mint: SOL, raw: 5n }, buy: { mint: USDC, raw: 5n } },
];

function setup(refuse: ReadonlySet<string> = new Set()) {
  const rows = TXS.map((t) => signatureRow(sig(t.n), t.at, t.failed === true));
  const rpc = fakeRpc({
    getSignaturesForAddress: ([, config]) => {
      const { limit, before } = config as { limit: number; before?: string };
      const start = before === undefined ? 0 : rows.findIndex((r) => r.signature === before) + 1;
      return rows.slice(start, start + limit);
    },
    getTransaction: ([s]) => {
      if (refuse.has(s as string)) throw { code: -32_015, message: "unsupported version" };
      const t = TXS.find((x) => sig(x.n) === s);
      if (t === undefined || t.missing === true) return null;
      return rawSwapTx({
        signature: sig(t.n),
        blockTimeS: t.txTime === null ? null : t.at,
        ...(t.payer === undefined ? {} : { payer: t.payer }),
        ...(t.failed === true ? { failed: true } : {}),
        sell: t.sell,
        buy: t.buy,
      });
    },
  });
  const clock = fixedClock((T + 60) * 1000);
  const client = testRpc(rpc.fetch, { clock, log: captureLog(), timers: fakeTimers(clock) });
  return { rpc, client };
}

const options = (maxSwaps: number, scanCap = 200) => ({
  wallet: wallet(WALLET),
  window: { from: unixMs(T * 1000), to: unixMs((T + 60) * 1000) },
  scanCap,
  maxSwaps,
});

describe("discoverReport", () => {
  it("keeps the newest swaps and accounts for every other signature", async () => {
    const { client } = setup();
    const progress: DiscoverProgress[] = [];
    const found = await discoverReport(client, options(2), (p) => progress.push(p));
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(2)]);
    expect(found).toMatchObject({
      scanned: 9,
      skipped: { failed_tx: 1, not_signer: 1, transfer: 1, no_change: 1 },
      // One transaction the node no longer has, one swap with no block time.
      missing: 2,
      overLimit: 1,
      complete: true,
    });
    expect(progress.at(-1)).toEqual({ fetched: 8, total: 8 });
  });

  it("reads each swap's legs, fees, venue and candidate pools", async () => {
    const { client } = setup();
    const [first] = (await discoverReport(client, options(1))).swaps;
    expect(first?.blockTime).toBe((T + 50) * 1000);
    expect(first?.swap.sell).toEqual({ mint: SOL, raw: 1_000_000_000n, decimals: 9 });
    expect(first?.swap.buy).toEqual({ mint: USDC, raw: 150n, decimals: 6 });
    expect(first?.swap.fees.map((f) => [f.kind, f.amount.raw, f.payer])).toEqual([
      ["base", 5_000n, "wallet"],
    ]);
    expect(first?.venue.label).toBe("Raydium CPMM");
    expect(first?.candidates.length).toBeGreaterThan(0);
  });

  it("keeps every swap when the limit allows", async () => {
    const { client } = setup();
    const found = await discoverReport(client, options(10));
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(2), sig(3)]);
    expect(found.overLimit).toBe(0);
  });

  it("stops at the scan cap and says the window is incomplete", async () => {
    const { client, rpc } = setup();
    const found = await discoverReport(client, options(10, 2));
    expect(found).toMatchObject({ scanned: 2, complete: false, overLimit: 0 });
    expect(found.swaps).toHaveLength(2);
    expect(rpc.calls.filter((c) => c.method === "getTransaction")).toHaveLength(2);
  });

  it("finds nothing outside the window", async () => {
    const { client } = setup();
    const late = {
      ...options(10),
      window: { from: unixMs((T + 51) * 1000), to: unixMs((T + 60) * 1000) },
    };
    const found = await discoverReport(client, late);
    expect(found).toMatchObject({ swaps: [], scanned: 0, overLimit: 0, missing: 0 });
  });

  it("counts a transaction the node refuses as missing instead of failing the batch", async () => {
    const { client, rpc } = setup(new Set([sig(2)]));
    const found = await discoverReport(client, options(10));
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(3)]);
    expect(found.missing).toBe(3);
    // One batch, then each of its signatures alone.
    expect(rpc.calls.filter((c) => c.method === "getTransaction")).toHaveLength(16);
  });

  it("still fails the read on a rate limit (the job retries it)", async () => {
    const { client } = setup();
    const limited = {
      ...client,
      getTransactions: async () => {
        throw new ApiError("upstream_unavailable", "x", { reason: "rate_limited", code: 429 });
      },
    };
    await expect(discoverReport(limited, options(10))).rejects.toThrow(ApiError);
  });

  it("a zero limit keeps nothing and counts every swap as over the limit", async () => {
    const { client } = setup();
    const found = await discoverReport(client, options(0));
    expect(found).toMatchObject({ swaps: [], overLimit: 3 });
  });

  it("lists every dated swap as the wallet's own, including those over the limit", async () => {
    const { client } = setup();
    const found = await discoverReport(client, options(1));
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1)]);
    expect(found.own).toEqual([
      { signature: sig(1), blockTime: (T + 50) * 1000, mints: [SOL, USDC] },
      { signature: sig(2), blockTime: (T + 40) * 1000, mints: [USDC, SOL] },
      { signature: sig(3), blockTime: (T + 30) * 1000, mints: [USDC, mintOf(7)] },
    ]);
  });
});
