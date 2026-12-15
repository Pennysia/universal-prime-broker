import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import type { Price, Raw } from "@upb/core/model/amount";
import type { Observed } from "@upb/core/model/observed";
import type { FillRow, UnpricedReason } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { unpricedLabel, unpricedTitle } from "../../lib/report/reasons";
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
/** A guarded row (decision 0006): the reference stays, the cost is gone. */
function guarded(reason: UnpricedReason): FillRow {
  return { ...PENDING, reference: PRICED.reference, unpricedReason: reason };
}
const GUARDS = ["volatile", "dust", "not_comparable"] as const;
/** A thin reference: no band, the cost kept for display, out of every total. */
const THIN: FillRow = {
  ...PRICED,
  unpricedReason: "thin_pool",
  reference: PRICED.reference === null ? null : { ...PRICED.reference, bandCentiBps: null },
  cost: { ...PRICED.cost, lowerBoundCentiBps: null, class: null },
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
    ["volatile, reference kept", guarded("volatile"), "unpriced"],
    ["dust, reference kept", guarded("dust"), "unpriced"],
    ["not comparable, reference kept", guarded("not_comparable"), "unpriced"],
    ["thin pool", THIN, "unpriced"],
  ])("market before fill: %s", (_, row, kind) => {
    expect(marketBeforeFill(row).kind).toBe(kind);
  });

  it("a guarded row has no market out; a thin row keeps its own", () => {
    expect(marketBeforeFill(guarded("dust"))).toEqual({
      kind: "unpriced",
      reason: "dust",
      raw: null,
    });
    expect(marketBeforeFill(THIN)).toEqual({
      kind: "unpriced",
      reason: "thin_pool",
      raw: PRICED.cost.marketOut,
    });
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
    expect(html).toContain(">No pool<");
  });

  it.each(GUARDS)("guard %s: the report's label and reason, no value, source kept", (reason) => {
    const html = markup(<Receipt row={guarded(reason)} />);
    expect(html).toContain(`>${unpricedLabel(reason)}<`);
    expect(html).toContain(`title="${unpricedTitle(reason)}"`);
    expect(html).toContain("GeckoTerminal · ≤ 64 s");
    expect(html).not.toContain("8.7 bps");
    expect(html).not.toContain("No reference");
    expect(html).not.toContain(">pending<");
  });

  it("thin pool: labelled as in the report, market out and vs market still shown", () => {
    const html = markup(<Receipt row={THIN} />);
    expect(html).toContain(`>${unpricedLabel("thin_pool")}<`);
    expect(html).toContain(`title="${unpricedTitle("thin_pool")}"`);
    expect(html).toContain("8.7 bps");
    expect(html).not.toContain("± 15.0 bps");
  });

  it("renders the Execution Scorecard alongside the receipt ladder", () => {
    const html = markup(
      <Receipt
        row={{ ...PAIR_AT_QUOTE, poolVolumeSharePct: 12.5 }}
        provider="jupiter"
        initialDelivery={{
          global: {
            fillCount: 10,
            medianLandedVsQuotedBps: 1,
            beatQuoteRateBps: 9_000,
            beatQuoteRate: 0.9,
          },
          providers: {
            jupiter: {
              fillCount: 10,
              medianLandedVsQuotedBps: 1,
              beatQuoteRateBps: 9_000,
              beatQuoteRate: 0.9,
            },
          },
          sinceMs: null,
        }}
      />,
    );
    expect(html).toContain("Execution Scorecard");
    expect(html).toContain("12.5%");
    expect(html).toContain("90.0%");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
