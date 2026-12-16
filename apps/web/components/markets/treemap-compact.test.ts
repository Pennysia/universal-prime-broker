import { describe, expect, it } from "vitest";
import type { HealthMapGroup } from "./health-types";
import { curateCompactGroups, fitTileSymbol } from "./treemap-compact";
import { layoutMarketMap } from "./treemap-layout";

function mkGroup(id: string, mcap: number, count: number): HealthMapGroup {
  return {
    id,
    name: id.toUpperCase(),
    industryId: id,
    marketCapUsd: mcap,
    volume24hUsd: mcap * 0.1,
    change24hPct: 1.5,
    tokens: Array.from({ length: count }, (_, i) => ({
      id: `${id}-${i}`,
      symbol: `${id.slice(0, 2).toUpperCase()}${i}`,
      name: `${id} token ${i}`,
      priceUsd: 10,
      marketCapUsd: mcap / (i + 1),
      volume24hUsd: (mcap * 0.1) / (i + 1),
      change1hPct: 0.2,
      change24hPct: i % 2 === 0 ? 2.1 : -1.8,
      change7dPct: 4,
      submarketId: id,
      submarketName: id.toUpperCase(),
      logoUrl: null,
      athChangePct: null,
      hasPerp: false,
      industryId: id,
      tradeHref: null,
    })),
  };
}

describe("treemap-compact", () => {
  it("curates mobile multi-sector groups so every tile on a 375x320 screen fits a symbol", () => {
    const groups = [
      mkGroup("layer1", 1_000_000_000, 12),
      mkGroup("stablecoins", 220_000_000, 8),
      mkGroup("rwa", 80_000_000, 8),
      mkGroup("defi", 60_000_000, 8),
      mkGroup("meme", 35_000_000, 8),
      mkGroup("gaming", 10_000_000, 6),
    ];
    const curated = curateCompactGroups(groups, { singleCategory: false });
    expect(curated.map((g) => g.tokens.length)).toEqual([5, 3, 2, 2, 2]);

    const laidOut = layoutMarketMap(curated, {
      width: 375,
      height: 320,
      groupHeaderH: 18,
      groupGap: 5,
      tileGap: 1.5,
    });
    const tiles = laidOut.flatMap((g) => g.tiles);
    expect(tiles).toHaveLength(14);
    for (const tile of tiles) {
      expect(
        fitTileSymbol(tile.token.symbol, tile.width, tile.height),
        `${tile.token.symbol} (${tile.width.toFixed(1)}x${tile.height.toFixed(1)})`,
      ).not.toBeNull();
    }
  });

  it("caps single-category mobile view to top 12 tokens", () => {
    const curated = curateCompactGroups([mkGroup("defi", 500_000_000, 24)], {
      singleCategory: true,
    });
    expect(curated).toHaveLength(1);
    expect(curated[0]?.tokens).toHaveLength(12);
  });

  it("truncates long symbols only when a tile is too narrow, and hides only on tiny slivers", () => {
    expect(fitTileSymbol("BTC", 80, 50)).toBe("BTC");
    expect(fitTileSymbol("FARTCOIN", 36, 20)).toBe("FART…");
    expect(fitTileSymbol("BTC", 16, 12)).toBeNull();
  });
});
