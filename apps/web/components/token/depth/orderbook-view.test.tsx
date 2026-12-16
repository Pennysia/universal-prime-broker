import { unixMs } from "@upb/core/model/amount";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ALL_L2_BOOK_VENUES,
  bidImbalancePct,
  filterBookSide,
  formatCrossedOrSpreadBps,
  summarizeVenueHealth,
} from "./orderbook-view";
import { TokenOrderbook } from "./TokenOrderbook";
import type { OrderbookResponse } from "./types";

const INLINE_STYLE = / style\s*=/;

describe("multi-venue orderbook view helpers & TokenOrderbook rendering", () => {
  it("filters venues client-side, recomputes totals, and calculates imbalance & health stats", () => {
    expect(ALL_L2_BOOK_VENUES).toHaveLength(9);
    const levels = [
      { price: 54.1, size: 10, total: 10, venue: "bullet" },
      { price: 54.09, size: 25, total: 35, venue: "phoenix" },
      { price: 54.08, size: 5, total: 40, venue: "imperial" },
    ];
    const filtered = filterBookSide(levels, new Set(["bullet", "imperial"]), 10);
    expect(filtered).toEqual([
      { price: 54.1, size: 10, total: 10, venue: "bullet" },
      { price: 54.08, size: 5, total: 15, venue: "imperial" },
    ]);

    const asks = [{ price: 54.12, size: 5, total: 5, venue: "bullet" }];
    expect(bidImbalancePct(filtered, asks)).toBe(75);
    expect(formatCrossedOrSpreadBps(-3.4, true)).toBe("Crossed 3.4 bps");
    expect(formatCrossedOrSpreadBps(1.85, false)).toBe("1.85 bps");

    const health = summarizeVenueHealth([
      { venue: "bullet", healthy: true, latencyMs: 180, stale: false, bestBid: 54, bestAsk: 54.1 },
      { venue: "phoenix", healthy: true, latencyMs: 120, stale: false, bestBid: 54, bestAsk: 54.1 },
      {
        venue: "velocity",
        healthy: false,
        latencyMs: 3500,
        stale: false,
        bestBid: null,
        bestAsk: null,
      },
    ]);
    expect(health).toEqual({ liveCount: 2, totalCount: 3, medianMs: 180 });
  });

  it("renders all 9 venue toggles, venue tags, crossed arb pill, and SVG imbalance bar without inline styles", () => {
    const sample: OrderbookResponse = {
      mint: "So11111111111111111111111111111111111111112",
      symbol: "SOL",
      mode: "l2",
      venue: "bullet+phoenix+imperial+velocity",
      venues: ["bullet", "phoenix", "imperial", "velocity"],
      bids: [{ price: 54.2, size: 18, total: 18, venue: "phoenix" }],
      asks: [{ price: 54.1, size: 6, total: 6, venue: "bullet" }],
      midPrice: 54.15,
      spreadBps: -18.47,
      crossed: true,
      arbEdgeBps: 12.5,
      venueStats: [
        {
          venue: "bullet",
          healthy: true,
          latencyMs: 140,
          stale: false,
          bestBid: 54.05,
          bestAsk: 54.1,
        },
        {
          venue: "phoenix",
          healthy: true,
          latencyMs: 110,
          stale: false,
          bestBid: 54.2,
          bestAsk: 54.25,
        },
      ],
      observedAt: unixMs(1_797_450_000_000),
      source: "bullet+phoenix",
      reason: null,
    };
    const html = renderToStaticMarkup(
      <TokenOrderbook
        mint="So11111111111111111111111111111111111111112"
        symbol="SOL"
        open={true}
        initialData={sample}
      />,
    );
    expect(html).not.toMatch(INLINE_STYLE);
    for (const label of ["Bullet", "Imperial", "Velocity", "Pacifica", "Phoenix", "Bulk"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('src="/brand/sources/bullet.png"');
    expect(html).toContain('src="/brand/sources/phoenix.png"');
    expect(html).not.toContain(">BUL</span>");
    expect(html).not.toContain(">PHX</span>");
    expect(html).toContain("Crossed 18.5 bps");
    expect(html).toContain("Arb +12.5 bps");
    expect(html).toContain("Orderbook imbalance 75% bids");
    expect(html).toContain("2/2 live");
  });
});
