import { describe, expect, it } from "vitest";
import {
  layoutMarketMap,
  squarify,
  type TreemapGroupInput,
  type TreemapRect,
  type TreemapTokenInput,
  treemapLabelTier,
  treemapTone,
} from "./treemap-layout";

function token(
  id: string,
  symbol: string,
  marketCapUsd: number | null,
  volume24hUsd: number | null,
  change24hPct: number | null = 1.5,
  extra: Partial<TreemapTokenInput> = {},
): TreemapTokenInput {
  return { id, symbol, name: symbol, marketCapUsd, volume24hUsd, change24hPct, ...extra };
}

function group(
  id: string,
  name: string,
  tokens: readonly TreemapTokenInput[],
  change24hPct: number | null = 1.2,
): TreemapGroupInput {
  let marketCapUsd = 0;
  let volume24hUsd = 0;
  for (const t of tokens) {
    if (t.marketCapUsd !== null && t.marketCapUsd > 0) marketCapUsd += t.marketCapUsd;
    if (t.volume24hUsd !== null && t.volume24hUsd > 0) volume24hUsd += t.volume24hUsd;
  }
  return { id, name, change24hPct, marketCapUsd, volume24hUsd, tokens };
}

function overlaps(a: TreemapRect, b: TreemapRect, eps = 1e-4): boolean {
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.y < b.y + b.height - eps &&
    a.y + a.height > b.y + eps
  );
}

function assertContained(child: TreemapRect, parent: TreemapRect, eps = 1e-4): void {
  expect(child.x).toBeGreaterThanOrEqual(parent.x - eps);
  expect(child.y).toBeGreaterThanOrEqual(parent.y - eps);
  expect(child.x + child.width).toBeLessThanOrEqual(parent.x + parent.width + eps);
  expect(child.y + child.height).toBeLessThanOrEqual(parent.y + parent.height + eps);
}

function assertPairwiseDisjoint(rects: readonly TreemapRect[]): void {
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    if (!a) continue;
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      if (!b) continue;
      expect(overlaps(a, b)).toBe(false);
    }
  }
}

describe("treemapTone and treemapLabelTier", () => {
  it("maps percentage changes across all 9 diverging tones and handles missing/flat values", () => {
    expect(treemapTone(null)).toBe("flat");
    expect(treemapTone(undefined)).toBe("flat");
    expect(treemapTone(Number.NaN)).toBe("flat");
    expect(treemapTone(0)).toBe("flat");
    expect(treemapTone(0.04)).toBe("flat");
    expect(treemapTone(-0.04)).toBe("flat");
    expect(treemapTone(0.5)).toBe("up1");
    expect(treemapTone(2.0)).toBe("up2");
    expect(treemapTone(4.5)).toBe("up3");
    expect(treemapTone(8.0)).toBe("up4");
    expect(treemapTone(-0.5)).toBe("down1");
    expect(treemapTone(-2.0)).toBe("down2");
    expect(treemapTone(-4.5)).toBe("down3");
    expect(treemapTone(-7.2)).toBe("down4");
  });

  it("assigns label tiers based on tile dimensions", () => {
    expect(treemapLabelTier(140, 80)).toBe("lg");
    expect(treemapLabelTier(90, 50)).toBe("md");
    expect(treemapLabelTier(50, 26)).toBe("sm");
    expect(treemapLabelTier(24, 18)).toBe("none");
    expect(treemapLabelTier(120, 18)).toBe("none");
  });
});

describe("squarify", () => {
  it("tiles bounds exactly with zero overlap, proportional area, and Bruls-Huizing-van Wijk aspect ratios", () => {
    // Classic paper example: weights [6, 6, 4, 3, 2, 2, 1] in 6x4 (worst optimal aspect = 25/9 ≈ 2.78).
    const bounds: TreemapRect = { x: 0, y: 0, width: 600, height: 400 };
    const weights = [6, 6, 4, 3, 2, 2, 1];
    const boxes = squarify(
      weights.map((weight, i) => ({ item: `item-${i}`, weight })),
      bounds,
    );

    expect(boxes).toHaveLength(weights.length);
    assertPairwiseDisjoint(boxes);

    let areaSum = 0;
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    for (const box of boxes) {
      assertContained(box, bounds);
      const area = box.width * box.height;
      areaSum += area;
      const expectedArea = (box.weight / totalWeight) * bounds.width * bounds.height;
      expect(area).toBeCloseTo(expectedArea, 4);

      const aspect = Math.max(box.width / box.height, box.height / box.width);
      expect(aspect).toBeLessThanOrEqual(25 / 9 + 1e-4);
    }
    expect(areaSum).toBeCloseTo(bounds.width * bounds.height, 4);
  });

  it("preserves area monotonicity across sorted weights", () => {
    const bounds: TreemapRect = { x: 10, y: 20, width: 920, height: 560 };
    const boxes = squarify(
      [
        { item: "small", weight: 5 },
        { item: "huge", weight: 500 },
        { item: "mid", weight: 120 },
        { item: "tiny", weight: 2 },
        { item: "large", weight: 240 },
      ],
      bounds,
    );

    expect(boxes.map((b) => b.item)).toEqual(["huge", "large", "mid", "small", "tiny"]);
    for (let i = 1; i < boxes.length; i++) {
      const prev = boxes[i - 1];
      const curr = boxes[i];
      if (!prev || !curr) continue;
      expect(prev.width * prev.height).toBeGreaterThan(curr.width * curr.height);
    }
  });
});

describe("layoutMarketMap", () => {
  const sampleGroups: readonly TreemapGroupInput[] = [
    group("l1", "Layer 1", [
      token("btc", "BTC", 1_200_000, 45_000, 3.2, { change1hPct: 0.4, change7dPct: 8.5 }),
      token("eth", "ETH", 380_000, 22_000, -1.1, { change1hPct: -0.2, change7dPct: 4.1 }),
      token("sol", "SOL", 90_000, 8_000, 6.8, { change1hPct: 1.5, change7dPct: 14.0 }),
    ]),
    group("defi", "DeFi", [
      token("jup", "JUP", 45_000, 12_000, -6.5, { change1hPct: -2.4, change7dPct: -9.0 }),
      token("ray", "RAY", 25_000, 9_000, 0.02, { change1hPct: 0.0, change7dPct: -0.01 }),
      token("orca", "ORCA", 12_000, 4_000, 2.4, { change1hPct: 0.8, change7dPct: 3.2 }),
    ]),
    group("meme", "Meme", [
      token("bonk", "BONK", 30_000, 28_000, 9.1),
      token("wif", "WIF", 18_000, 22_000, -3.4),
    ]),
  ];

  it("lays out non-overlapping outer groups and contained inner tiles within canvas bounds", () => {
    const canvas: TreemapRect = { x: 0, y: 0, width: 920, height: 560 };
    const laid = layoutMarketMap(sampleGroups, {
      width: 920,
      height: 560,
      metric: "marketCap",
      groupHeaderH: 20,
      groupGap: 4,
      tileGap: 2,
    });

    expect(laid).toHaveLength(3);
    expect(laid.map((g) => g.group.id)).toEqual(["l1", "defi", "meme"]);
    assertPairwiseDisjoint(laid);

    for (const g of laid) {
      assertContained(g, canvas);
      expect(g.headerHeight).toBe(20);
      const body: TreemapRect = {
        x: g.x,
        y: g.y + g.headerHeight,
        width: g.width,
        height: g.height - g.headerHeight,
      };
      expect(g.tiles).toHaveLength(g.group.tokens.length);
      assertPairwiseDisjoint(g.tiles);

      for (const tile of g.tiles) {
        assertContained(tile, body);
        expect(tile.width).toBeGreaterThan(0);
        expect(tile.height).toBeGreaterThan(0);
      }

      for (let t = 1; t < g.tiles.length; t++) {
        const prev = g.tiles[t - 1];
        const curr = g.tiles[t];
        if (!prev || !curr) continue;
        expect(prev.weight).toBeGreaterThanOrEqual(curr.weight);
        expect(prev.width * prev.height).toBeGreaterThanOrEqual(curr.width * curr.height - 1);
      }
    }
  });

  it("switches tile sizing cleanly between marketCap and volume metrics", () => {
    const byCap = layoutMarketMap(sampleGroups, { width: 920, height: 560, metric: "marketCap" });
    const byVol = layoutMarketMap(sampleGroups, { width: 920, height: 560, metric: "volume" });

    // Under volume: l1 = 75k, meme = 32k, defi = 25k -> meme overtakes defi.
    expect(byCap.map((g) => g.group.id)).toEqual(["l1", "defi", "meme"]);
    expect(byVol.map((g) => g.group.id)).toEqual(["l1", "meme", "defi"]);
  });

  it("switches tile tone and changePct cleanly across 1h, 24h, and 7d windows", () => {
    const h1 = layoutMarketMap(sampleGroups, { width: 920, height: 560, changeWindow: "1h" });
    const d7 = layoutMarketMap(sampleGroups, { width: 920, height: 560, changeWindow: "7d" });

    const btc1h = h1[0]?.tiles.find((t) => t.token.id === "btc");
    const btc7d = d7[0]?.tiles.find((t) => t.token.id === "btc");
    const eth1h = h1[0]?.tiles.find((t) => t.token.id === "eth");
    const eth7d = d7[0]?.tiles.find((t) => t.token.id === "eth");

    expect(btc1h?.changePct).toBe(0.4);
    expect(btc1h?.tone).toBe("up1");
    expect(btc7d?.changePct).toBe(8.5);
    expect(btc7d?.tone).toBe("up4");
    expect(eth1h?.tone).toBe("down1");
    expect(eth7d?.tone).toBe("up3");
  });

  it("damps mega-cap dominance (e.g. BTC) so smaller sectors stay readable while preserving monotonicity", () => {
    const realistic: readonly TreemapGroupInput[] = [
      group("l1", "Layer 1", [
        token("btc", "BTC", 950e9, 25e9, 1.6),
        token("eth", "ETH", 180e9, 10e9, 0.3),
        token("sol", "SOL", 35e9, 3.2e9, 0.7),
        token("bnb", "BNB", 80e9, 1.5e9, 1.2),
        token("xrp", "XRP", 65e9, 2.0e9, -0.5),
      ]),
      group("stable", "Stablecoins", [
        token("usdt", "USDT", 172e9, 37e9, 0.02),
        token("usdc", "USDC", 60e9, 10e9, 0.01),
        token("usds", "USDS", 8e9, 0.5e9, 0.0),
      ]),
      group("defi", "DeFi", [
        token("hype", "HYPE", 14e9, 0.9e9, 3.1),
        token("aave", "AAVE", 4e9, 0.4e9, 1.8),
        token("jup", "JUP", 2.5e9, 0.3e9, 2.2),
        token("ray", "RAY", 1.8e9, 0.25e9, -1.1),
      ]),
      group("rwa", "RWA", [
        token("ondo", "ONDO", 3.5e9, 0.3e9, 2.5),
        token("paxg", "PAXG", 2.2e9, 0.15e9, 0.6),
        token("nvda", "NVDAx", 1.4e9, 0.1e9, 4.1),
      ]),
      group("meme", "Memes", [
        token("doge", "DOGE", 22e9, 1.8e9, -1.4),
        token("pepe", "PEPE", 4.5e9, 0.8e9, 5.2),
        token("bonk", "BONK", 1.9e9, 0.4e9, 3.9),
      ]),
    ];

    const W = 920;
    const H = 560;
    const laid = layoutMarketMap(realistic, {
      width: W,
      height: H,
      metric: "marketCap",
      groupHeaderH: 20,
      groupGap: 6,
      tileGap: 2,
    });

    expect(laid).toHaveLength(5);
    assertPairwiseDisjoint(laid);

    const l1 = laid.find((g) => g.group.id === "l1");
    const btc = l1?.tiles.find((t) => t.token.id === "btc");
    const eth = l1?.tiles.find((t) => t.token.id === "eth");
    const sol = l1?.tiles.find((t) => t.token.id === "sol");
    expect(btc).toBeDefined();
    expect(eth).toBeDefined();
    expect(sol).toBeDefined();
    if (!btc || !eth || !sol) return;

    // Raw token marketCapUsd is preserved untouched for display.
    expect(btc.token.marketCapUsd).toBe(950e9);
    expect(btc.weight).toBe(950e9);

    // Damping keeps BTC well below 35% of the canvas (linear would give >55%).
    const btcShare = (btc.width * btc.height) / (W * H);
    expect(btcShare).toBeLessThan(0.35);
    expect(btcShare).toBeGreaterThan(0.12);

    // Monotonicity strictly holds: BTC > ETH > SOL in both raw cap and rendered area.
    expect(btc.width * btc.height).toBeGreaterThan(eth.width * eth.height);
    expect(eth.width * eth.height).toBeGreaterThan(sol.width * sol.height);

    // Smaller sectors (DeFi, RWA, Memes) gain dramatic readability over linear shares.
    const totalRawCap = realistic.reduce((acc, g) => acc + g.marketCapUsd, 0);
    for (const sectorId of ["defi", "rwa", "meme"]) {
      const g = laid.find((entry) => entry.group.id === sectorId);
      expect(g).toBeDefined();
      if (!g) continue;
      const areaShare = (g.width * g.height) / (W * H);
      const linearShare = g.group.marketCapUsd / totalRawCap;
      expect(areaShare).toBeGreaterThan(linearShare * 3);
      expect(areaShare).toBeGreaterThan(0.025);
    }
  });

  it("fails closed on empty groups, non-positive bounds, and zero/null weights", () => {
    expect(layoutMarketMap([], { width: 920, height: 560 })).toEqual([]);
    expect(layoutMarketMap(sampleGroups, { width: 0, height: 560 })).toEqual([]);
    expect(layoutMarketMap(sampleGroups, { width: 920, height: -10 })).toEqual([]);
    expect(layoutMarketMap(sampleGroups, { width: Number.NaN, height: 560 })).toEqual([]);

    const mixed: readonly TreemapGroupInput[] = [
      group("zero-only", "Zero Only", [
        token("a", "A", 0, 0, 1),
        token("b", "B", null, -5, 2),
        token("c", "C", Number.NaN, Number.POSITIVE_INFINITY, 3),
      ]),
      group("partial", "Partial", [
        token("bad", "BAD", 0, 0, -2),
        token("good", "GOOD", 1000, 500, 4.2),
      ]),
    ];
    const laid = layoutMarketMap(mixed, { width: 600, height: 300, metric: "marketCap" });
    expect(laid).toHaveLength(1);
    expect(laid[0]?.group.id).toBe("partial");
    expect(laid[0]?.tiles).toHaveLength(1);
    expect(laid[0]?.tiles[0]?.token.id).toBe("good");
    expect(laid[0]?.tiles[0]?.tone).toBe("up3");
    expect(laid[0]?.tiles[0]?.labelTier).toBe("lg");
  });
});
