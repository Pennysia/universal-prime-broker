/**
 * A receipt and the report row for the same signature (design 3.6, D5): the receipt gives
 * priceFill the same fill and own swaps a report's discovery gives it, and builds its row with
 * the same function. SOL in USD for SOL fees comes from different places (the receipt: SOL's
 * pinned minute candle; the report: its other rows' observations), so the net and the fees in
 * USD agree only when the report observed the same candle. Lives above the services because it
 * reads both.
 */
import type { PriceFillInput } from "@upb/coingecko/types";
import type { Mint, Price, Raw, UnixMs } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { TokenLeg } from "@upb/core/model/report";
import { reviewedToken } from "@upb/core/tokens/reviewed";
import { candidateAccounts, venueOf } from "@upb/solana/read/labels";
import { parseWalletSwap } from "@upb/solana/read/wallet-swap";
import type { Address, ParsedTx } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { readReceipt } from "./services/orders/receipt";
import { SOL, USDC_LEG } from "./services/orders/testing";
import { landedOrder } from "./services/orders/testing-order";
import {
  JUP_LEG,
  pricedWith,
  receiptCoinGecko,
  solUsdSeries,
  usdcJupReference,
} from "./services/orders/testing-receipt";
import { rowFor, solUsdObservations } from "./services/report/rows";
import type { ScreenedSwap } from "./services/report/screen";
import { fillOf } from "./services/report/view";

const KEYS = testKeypair();

function legOf(mint: Mint, amount: Raw): TokenLeg {
  const token = reviewedToken(mint);
  if (token === null) throw new Error("not reviewed");
  return {
    mint,
    raw: amount,
    decimals: token.decimals,
    program: token.program,
    symbol: token.symbol,
  };
}

/** The landed transaction as a report's discovery and screen read it. */
function screened(tx: ParsedTx, wallet: Address): ScreenedSwap {
  const parsed = parseWalletSwap(tx, wallet);
  if (!parsed.ok || tx.blockTime === null) throw new Error("not a swap");
  const { swap } = parsed;
  return {
    found: {
      swap,
      blockTime: tx.blockTime as UnixMs,
      venue: venueOf(tx),
      candidates: candidateAccounts(tx, wallet),
    },
    sell: legOf(swap.sell.mint, swap.sell.raw),
    buy: legOf(swap.buy.mint, swap.buy.raw),
    refused: null,
  };
}

/** A USDC→JUP order landed with an earlier own swap, its receipt, and the report's inputs. */
async function landedWithReceipt() {
  const clock = fixedClock();
  const pair = { sell: USDC_LEG, buy: JUP_LEG };
  const { order, chain } = await landedOrder(KEYS, clock, undefined, pair);
  const tx = chain.landed.get(order.signature ?? "");
  if (tx?.blockTime == null) throw new Error("no tx");
  const at = tx.blockTime;
  // An earlier own swap on the same pair, inside the reference window.
  const earlierAt = (at - 90_000) as UnixMs;
  chain.landed.set("earlier-own-swap", {
    ...tx,
    signature: "earlier-own-swap",
    blockTime: earlierAt,
  });
  chain.history = [
    { signature: tx.signature, slot: tx.slot, blockTime: at, failed: false },
    { signature: "earlier-own-swap", slot: tx.slot - 200n, blockTime: earlierAt, failed: false },
  ];
  const cg = receiptCoinGecko(
    (input) => pricedWith(usdcJupReference(input.fill.blockTime)),
    (query) => ({ ok: true, value: solUsdSeries(query, at, at + 600_000) }),
  );
  const outcome = await readReceipt({ rpc: chain, coingecko: cg, clock }, order);
  if (outcome.kind !== "done") throw new Error(outcome.kind);
  return { order, tx, at, earlierAt, cg, receipt: outcome.receipt };
}

describe("receipt and report row", () => {
  it("agree field by field, net included, when the report saw the same SOL candle", async () => {
    const { order, tx, at, earlierAt, cg, receipt } = await landedWithReceipt();

    // The report prices the same fill with the wallet's own swaps from its discovery.
    const s = screened(tx, tx.feePayer);
    const reportInput: PriceFillInput = {
      fill: fillOf(s),
      ownSwaps: [
        {
          signature: "earlier-own-swap",
          blockTime: earlierAt,
          mints: [USDC_LEG.mint, JUP_LEG.mint],
        },
        { signature: tx.signature, blockTime: at, mints: [USDC_LEG.mint, JUP_LEG.mint] },
      ],
      pinnedPools: cg.asked[0]?.pinnedPools ?? new Map(),
    };
    const asked = cg.asked[0];
    expect(asked?.fill).toEqual(reportInput.fill);
    // The fill's own entry never steps its reference back; the rest are the same swaps.
    expect(asked?.ownSwaps).toEqual(
      reportInput.ownSwaps.filter((o) => o.signature !== tx.signature),
    );

    // Another report row bought SOL near the fill: its USD leg is the same SOL candle.
    const query = cg.candleQueries[0];
    if (query === undefined) throw new Error("SOL in USD was not asked for");
    const series = solUsdSeries(query, at, at + 600_000);
    const last = series.candles.at(-1);
    if (last === undefined) throw new Error("no candle");
    const solUsd: Observed<Price> = {
      value: { value: last.close, base: SOL, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT pool OHLCV minute" },
      observedAt: last.start,
      fetchedAt: series.fetchedAt,
    };
    const solBuy = pricedWith({ ...usdcJupReference(at), buyUsd: solUsd });
    const reportRow = rowFor(
      s,
      pricedWith(usdcJupReference(at)),
      solUsdObservations([solBuy]),
      order.stages,
    );
    expect(receipt.row).toEqual(reportRow);
    expect(reportRow.landedNet).not.toBeNull();
  });

  it("differ only in the net and fees in USD when the report saw no SOL in USD", async () => {
    const { order, tx, receipt } = await landedWithReceipt();
    const reportRow = rowFor(
      screened(tx, tx.feePayer),
      pricedWith(usdcJupReference(tx.blockTime ?? 0)),
      solUsdObservations([]),
      order.stages,
    );
    expect(receipt.row.landedNet).not.toBeNull();
    expect(receipt.row.cost.feesUsd).not.toBeNull();
    expect(reportRow.landedNet).toBeNull();
    expect(reportRow.cost.feesUsd).toBeNull();
    const net = { landedNet: null, cost: { ...receipt.row.cost, feesUsd: null } };
    expect({ ...receipt.row, ...net }).toEqual(reportRow);
  });
});
