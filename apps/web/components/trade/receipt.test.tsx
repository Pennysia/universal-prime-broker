import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { Price, Raw } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillRow } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { decodeRow } from "../../lib/report/testing";
import { marketAtQuote, marketBeforeFill, receiptLadder } from "../../lib/trade/receipt";
import { markup } from "../../lib/ui/testing";
import { Receipt } from "./Receipt";

const PRICED = decodeRow(FILL_ROW_EXAMPLE);
const PENDING: FillRow = {
  ...PRICED,
  reference: null,
  unpricedReason: "pending",
  cost: {
    marketOut: null,
    vsMarketCentiBps: null,
    costUsd: null,
    feesUsd: null,
    lowerBoundCentiBps: null,
    class: null,
  },
};
/** The CoinGecko reference at quote recorded as a pair price: 150 USDC per SOL. */
const PAIR_AT_QUOTE: FillRow = {
  ...PRICED,
  stages: {
    ...PRICED.stages,
    quoteMarket: {
      ...(PRICED.stages.quoteMarket as Observed<Price>),
      value: { ...(PRICED.stages.quoteMarket as Observed<Price>).value, quote: PRICED.buy.mint },
    },
  },
};

describe("receipt figures", () => {
  it("the ladder is gross in buy units, in order", () => {
    expect(receiptLadder(PRICED, null).map((s) => [s.id, s.raw])).toEqual([
      ["marketAtQuote", null],
      ["quoted", 149_880_000n],
      ["builtMin", 149_130_600n],
      ["simulated", 149_875_000n],
      ["landed", 149_870_000n],
    ]);
  });

  it("market at quote converts a pair price, or takes the book's market out; never a USD price alone", () => {
    expect(marketAtQuote(PAIR_AT_QUOTE, null)).toBe(150_000_000n);
    expect(marketAtQuote(PRICED, null)).toBeNull();
    expect(marketAtQuote(PRICED, 149_990_000n as Raw)).toBe(149_990_000n);
  });

  it.each<[string, FillRow, string]>([
    ["priced", PRICED, "priced"],
    ["pending", PENDING, "pending"],
    ["no pool", { ...PENDING, unpricedReason: "no_pool" }, "unpriced"],
  ])("market before fill: %s", (_, row, kind) => {
    expect(marketBeforeFill(row).kind).toBe(kind);
  });
});

describe("Receipt", () => {
  it("with a priced reference: both market rows labelled, fees apart, net, vs market and band", () => {
    const html = markup(<Receipt row={PAIR_AT_QUOTE} />);
    for (const text of [
      "Market at quote",
      ">CoinGecko<",
      "Quoted",
      "Minimum",
      "Simulated",
      "Landed",
      "Network fee",
      "Net",
      "Market before fill",
      "GeckoTerminal · ≤ 64 s",
      "8.7 bps",
      "± 15.0 bps",
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('value="150000000"');
    expect(html).toContain('value="149869250"');
    expect(html).not.toContain("Pending");
  });

  it("pending: the market before fill says pending, never 0", () => {
    const html = markup(<Receipt row={PENDING} />);
    expect(html).toContain(">pending<");
    expect(html).toContain("Pending");
    expect(html).not.toContain("GeckoTerminal");
    expect(html).toContain('title="Pending"');
  });

  it("an unpriced row says why", () => {
    const html = markup(<Receipt row={{ ...PENDING, unpricedReason: "no_pool" }} />);
    expect(html).toContain('title="No GeckoTerminal pool for this pair"');
  });
});
