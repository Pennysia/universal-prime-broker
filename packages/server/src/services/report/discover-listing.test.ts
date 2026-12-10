/**
 * Analyst's optional second listing: the wallet's indexed trades. When the capped signature
 * scan stops short, the listed swaps it did not return are read from RPC (never taken from
 * the listing), within the window and the swap limit; a complete scan ignores the listing.
 */
import type { WalletTradeHint } from "@upb/coingecko/endpoints/wallet-trades";
import { unixMs, wallet } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { discoverReport } from "./discover";
import { POOL, rawSwapTx, SOL, signatureOf, signatureRow, testRpc, USDC, WALLET } from "./testing";

const T = 1_796_900_000;
const sig = signatureOf;
/** Newest first: three swaps and a transfer. */
const TXS = [
  { n: 1, at: T + 50, sell: { mint: SOL, raw: 10n ** 9n }, buy: { mint: USDC, raw: 150n } },
  { n: 2, at: T + 40, sell: { mint: USDC, raw: 2_000n }, buy: { mint: SOL, raw: 1_000n } },
  { n: 3, at: T + 30, sell: { mint: USDC, raw: 7n }, buy: null },
  { n: 4, at: T + 20, sell: { mint: SOL, raw: 5n }, buy: { mint: USDC, raw: 5n } },
];

/** Listed but never in the scan: 5 is dated outside the window on chain, 6 is not served. */
const UNSCANNED = [
  { n: 5, at: T - 3_600, sell: { mint: SOL, raw: 3n }, buy: { mint: USDC, raw: 3n } },
];

function setup() {
  const rows = TXS.map((t) => signatureRow(sig(t.n), t.at));
  const reads: string[] = [];
  const rpc = fakeRpc({
    getSignaturesForAddress: ([, config]) => {
      const { limit, before } = config as { limit: number; before?: string };
      const start = before === undefined ? 0 : rows.findIndex((r) => r.signature === before) + 1;
      return rows.slice(start, start + limit);
    },
    getTransaction: ([s]) => {
      reads.push(s as string);
      const t = [...TXS, ...UNSCANNED].find((x) => sig(x.n) === s);
      if (t === undefined) return null;
      return rawSwapTx({ signature: sig(t.n), blockTimeS: t.at, sell: t.sell, buy: t.buy });
    },
  });
  const clock = fixedClock((T + 60) * 1000);
  const client = testRpc(rpc.fetch, { clock, log: captureLog(), timers: fakeTimers(clock) });
  return { client, reads };
}

const options = (scanCap: number, maxSwaps = 10) => ({
  wallet: wallet(WALLET),
  window: { from: unixMs(T * 1000), to: unixMs((T + 60) * 1000) },
  scanCap,
  maxSwaps,
});
const hint = (n: number, at: number): WalletTradeHint => ({
  txHash: sig(n),
  pools: [POOL],
  blockTime: unixMs(at * 1000),
  anomalous: false,
});
const listing = [hint(1, T + 50), hint(2, T + 40), hint(3, T + 30), hint(4, T + 20)];

describe("discovery with the wallet-trade listing", () => {
  it("reads the listed swaps a capped scan missed, from RPC, and keeps only real swaps", async () => {
    const { client, reads } = setup();
    const found = await discoverReport(client, options(1), undefined, listing);
    expect(found.complete).toBe(false);
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(2), sig(4)]);
    // The scan read sig 1; the listing added 2, 3 (a transfer, dropped) and 4.
    expect(reads).toEqual([sig(1), sig(2), sig(3), sig(4)]);
    expect(found.scanned).toBe(4);
    expect(found.skipped).toEqual({ transfer: 1 });
    expect(found.swaps[1]?.swap.sell).toEqual({ mint: USDC, raw: 2_000n, decimals: 6 });
  });

  it("counts every listed signature it reads: a swap, a skip or missing", async () => {
    const { client, reads } = setup();
    const listed = [...listing, hint(5, T + 10), hint(6, T + 5)];
    const found = await discoverReport(client, options(1), undefined, listed);
    expect(reads).toEqual([sig(1), sig(2), sig(3), sig(4), sig(5), sig(6)]);
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(2), sig(4)]);
    // 5's listed time was wrong (on chain it is outside the window): not counted.
    expect(found.scanned).toBe(5);
    expect(found.skipped).toEqual({ transfer: 1 });
    expect(found.missing).toBe(1);
    expect(found.own.map((o) => o.signature)).not.toContain(sig(5));
  });

  it("reads no more than the swap limit leaves room for, newest first", async () => {
    const { client, reads } = setup();
    const found = await discoverReport(client, options(1, 2), undefined, listing);
    expect(found.swaps.map((s) => s.swap.signature)).toEqual([sig(1), sig(2)]);
    expect(reads).toEqual([sig(1), sig(2)]);
  });

  it("ignores the listing when the scan covered the window, and listings outside it", async () => {
    const { client, reads } = setup();
    await discoverReport(client, options(200), undefined, listing);
    expect(reads).toEqual([sig(1), sig(2), sig(3), sig(4)]);
    const capped = setup();
    const outside = [hint(9, T - 3_600), hint(2, T + 40)];
    const found = await discoverReport(capped.client, options(1), undefined, outside);
    expect(capped.reads).toEqual([sig(1), sig(2)]);
    expect(found.swaps).toHaveLength(2);
  });
});
