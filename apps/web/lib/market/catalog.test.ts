import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { DEFAULT_WATCHLIST_MINTS, DEFAULT_WATCHLIST_SYMBOLS, readBookmarks } from "./bookmarks";
import {
  biggestMovers,
  CATEGORY_BY_SYMBOL,
  categoryIndex,
  enrichTokens,
  formatCompact,
  formatPct,
  formatUsd,
  isDollarStable,
  marketPulse,
  NON_USD_STABLE_SYMBOLS,
  TOKEN_CATEGORIES,
  type TokenMarketData,
  tokenCategory,
} from "./catalog";

function series(start: number, end: number, count = 30): number[] {
  return Array.from({ length: count }, (_, i) => start + ((end - start) * i) / (count - 1));
}

function marketRow(mint: string, overrides: Partial<TokenMarketData> = {}): TokenMarketData {
  return {
    mint,
    priceUsd: null,
    change1hPct: null,
    change24hPct: null,
    change7dPct: null,
    marketCapUsd: null,
    volume24hUsd: null,
    high24hUsd: null,
    low24hUsd: null,
    sparkline7d: null,
    observedAt: null,
    ...overrides,
  };
}

describe("token classification", () => {
  it("exposes all eight categories in exact tab order", () => {
    expect(TOKEN_CATEGORIES).toEqual([
      {
        id: "token",
        slug: "token",
        label: "Token",
        about: "Crypto tokens, biggest first.",
      },
      {
        id: "stable",
        slug: "stablecoin",
        label: "Stablecoin",
        about: "Dollar stablecoins, biggest first.",
      },
      {
        id: "wrapped",
        slug: "wrapped",
        label: "Wrapped",
        about: "Wrapped and bridged assets from other chains, biggest first.",
      },
      {
        id: "lst",
        slug: "lst",
        label: "LST",
        about: "Liquid staking tokens, biggest first.",
      },
      {
        id: "meme",
        slug: "meme",
        label: "Meme",
        about: "Meme coins, biggest first.",
      },
      {
        id: "stock",
        slug: "stock",
        label: "Stock",
        about: "Tokenized stocks, biggest first.",
      },
      {
        id: "fund",
        slug: "fund",
        label: "Fund",
        about: "Tokenized ETFs, treasury funds, and index portfolios, biggest first.",
      },
      {
        id: "commodity",
        slug: "commodity",
        label: "Commodity",
        about: "Tokenized commodities, biggest first.",
      },
    ]);
  });

  it("classifies all 67 reviewed tokens across all eight categories", () => {
    expect(REVIEWED_TOKENS).toHaveLength(67);

    // Every reviewed token has an explicit entry in CATEGORY_BY_SYMBOL.
    for (const token of REVIEWED_TOKENS) {
      expect(CATEGORY_BY_SYMBOL[token.symbol.toUpperCase()]).toBeDefined();
    }

    const grouped = new Map<string, string[]>();
    for (const token of REVIEWED_TOKENS) {
      const cat = tokenCategory(token.symbol);
      const list = grouped.get(cat) ?? [];
      list.push(token.symbol);
      grouped.set(cat, list);
    }

    expect(grouped.get("token")).toEqual([
      "SOL",
      "JUP",
      "JTO",
      "PYTH",
      "RAY",
      "ORCA",
      "KMNO",
      "MPLX",
      "MET",
      "DBR",
      "ORE",
      "PUMP",
      "JLP",
      "BP",
      "SKR",
      "ARC",
    ]);
    expect(grouped.get("stable")).toEqual([
      "USDC",
      "USDT",
      "PYUSD",
      "USDG",
      "USD1",
      "USDS",
      "EURC",
      "CASH",
      "JupUSD",
    ]);
    expect(grouped.get("wrapped")).toEqual(["cbBTC", "WBTC", "ETH", "ZEC", "HYPE"]);
    expect(grouped.get("lst")).toEqual([
      "mSOL",
      "JitoSOL",
      "JupSOL",
      "BNSOL",
      "dSOL",
      "INF",
      "bSOL",
      "PSOL",
      "bbSOL",
      "hSOL",
    ]);
    expect(grouped.get("meme")).toEqual([
      "BONK",
      "WIF",
      "TRUMP",
      "PENGU",
      "FARTCOIN",
      "USELESS",
      "jellyjelly",
    ]);
    expect(grouped.get("stock")).toEqual([
      "AAPLx",
      "MSFTx",
      "GOOGLx",
      "AMZNx",
      "NVDAx",
      "METAx",
      "TSLAx",
      "CRCLx",
      "MSTRx",
      "GMEx",
      "SPCX",
      "TTWO",
      "NVDA",
      "TSLA",
      "AMZN",
      "AMD",
      "SKHY",
    ]);
    expect(grouped.get("fund")).toEqual(["SPYx", "QQQx"]);
    expect(grouped.get("commodity")).toEqual(["GLDx"]);

    // Every category has at least one token.
    for (const cat of TOKEN_CATEGORIES) {
      expect((grouped.get(cat.id) ?? []).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("identifies USD-pegged stables and excludes EURC from dollar peg watch", () => {
    expect(NON_USD_STABLE_SYMBOLS.has("EURC")).toBe(true);
    expect(isDollarStable("USDC")).toBe(true);
    expect(isDollarStable("usdt")).toBe(true);
    expect(isDollarStable("PYUSD")).toBe(true);
    expect(isDollarStable("EURC")).toBe(false);
    expect(isDollarStable("eurc")).toBe(false);
    expect(isDollarStable("SOL")).toBe(false);
  });
});

describe("formatting helpers", () => {
  it("formats USD prices across large, standard, and sub-cent magnitudes", () => {
    expect(formatUsd(null)).toBe("—");
    expect(formatUsd(Number.NaN)).toBe("—");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(1)).toBe("$1.00");
    expect(formatUsd(142.35)).toBe("$142.35");
    expect(formatUsd(1234.5)).toBe("$1,234.50");
    expect(formatUsd(0.425)).toBe("$0.4250");
    expect(formatUsd(0.00001842)).toBe("$0.00001842");
  });

  it("formats compact USD figures cleanly", () => {
    expect(formatCompact(null)).toBe("—");
    expect(formatCompact(1_420_000_000)).toBe("$1.42B");
    expect(formatCompact(84_200_000)).toBe("$84.2M");
    expect(formatCompact(320_000)).toBe("$320K");
    expect(formatCompact(1_550_000_000_000)).toBe("$1.55T");
    expect(formatCompact(42.5)).toBe("$42.50");
  });

  it("formats signed percentages and renders null as em dash", () => {
    expect(formatPct(null)).toBe("—");
    expect(formatPct(4.21)).toBe("+4.21%");
    expect(formatPct(-1.08)).toBe("-1.08%");
    expect(formatPct(-0.001)).toBe("0.00%");
  });
});

describe("enrichTokens", () => {
  it("joins market snapshots, slices 24h sparklines, and keeps missing values null", () => {
    const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");
    const usdc = REVIEWED_TOKENS.find((t) => t.symbol === "USDC");
    expect(sol).toBeDefined();
    expect(usdc).toBeDefined();
    if (!sol || !usdc) return;

    const spark30 = series(100, 110, 30);
    const shortSpark = series(1, 1, 10);
    const map = new Map<string, TokenMarketData>([
      [
        sol.mint,
        marketRow(sol.mint, {
          priceUsd: 142.35,
          change24hPct: 4.5,
          marketCapUsd: 65_000_000_000,
          volume24hUsd: 3_200_000_000,
          sparkline7d: spark30,
          observedAt: 1_700_000_000_000,
        }),
      ],
      [
        usdc.mint,
        marketRow(usdc.mint, {
          priceUsd: 1,
          change24hPct: 0.01,
          sparkline7d: shortSpark,
        }),
      ],
    ]);

    const enriched = enrichTokens(REVIEWED_TOKENS, map);
    const solRow = enriched.find((t) => t.symbol === "SOL");
    const usdcRow = enriched.find((t) => t.symbol === "USDC");
    const bonkRow = enriched.find((t) => t.symbol === "BONK");

    expect(solRow?.category).toBe("token");
    expect(solRow?.categoryLabel).toBe("Token");
    expect(solRow?.priceUsd).toBe(142.35);
    expect(solRow?.sparkline24h).toHaveLength(25);
    expect(solRow?.sparkline24h?.[0]).toBe(spark30[5]);
    expect(solRow?.sparkline24h?.[24]).toBe(spark30[29]);

    // Fewer than 25 points yields null sparkline24h instead of synthesizing.
    expect(usdcRow?.sparkline24h).toBeNull();
    expect(usdcRow?.categoryLabel).toBe("Stablecoin");

    // Unmatched token has strictly null market fields.
    expect(bonkRow?.priceUsd).toBeNull();
    expect(bonkRow?.change24hPct).toBeNull();
    expect(bonkRow?.marketCapUsd).toBeNull();
    expect(bonkRow?.sparkline7d).toBeNull();
    expect(bonkRow?.sparkline24h).toBeNull();
  });
});

describe("marketPulse, biggestMovers, and categoryIndex", () => {
  it("returns null totals and flat marks when no market data is available", () => {
    const empty = enrichTokens(REVIEWED_TOKENS, new Map());
    const pulse = marketPulse(empty);
    expect(pulse.totalMarketCap).toBeNull();
    expect(pulse.totalVolume24h).toBeNull();
    expect(pulse.weightedChange24h).toBeNull();
    expect(pulse.upCount).toBe(0);
    expect(pulse.downCount).toBe(0);
    // 58 non-stables out of 67 reviewed tokens (9 stables).
    expect(pulse.marks).toHaveLength(58);
    expect(pulse.marks.every((m) => m === "flat")).toBe(true);
  });

  it("excludes stables from weighted change, breadth, and movers", () => {
    const bySym = Object.fromEntries(REVIEWED_TOKENS.map((t) => [t.symbol, t]));
    const sol = bySym["SOL"];
    const jup = bySym["JUP"];
    const bonk = bySym["BONK"];
    const usdc = bySym["USDC"];
    if (!sol || !jup || !bonk || !usdc) throw new Error("missing reviewed tokens");

    const map = new Map<string, TokenMarketData>([
      [
        sol.mint,
        marketRow(sol.mint, {
          change24hPct: 10,
          marketCapUsd: 300,
          volume24hUsd: 50,
          sparkline7d: series(100, 110, 25),
        }),
      ],
      [
        jup.mint,
        marketRow(jup.mint, {
          change24hPct: -2,
          marketCapUsd: 100,
          volume24hUsd: 20,
          sparkline7d: series(10, 9, 25),
        }),
      ],
      [
        bonk.mint,
        marketRow(bonk.mint, {
          change24hPct: 20,
          marketCapUsd: 100,
          volume24hUsd: 15,
        }),
      ],
      [
        usdc.mint,
        marketRow(usdc.mint, {
          change24hPct: 99,
          marketCapUsd: 10_000,
          volume24hUsd: 500,
        }),
      ],
    ]);

    const enriched = enrichTokens([sol, jup, bonk, usdc], map);
    const pulse = marketPulse(enriched);

    // Totals include all tokens (stables contribute cap and volume).
    expect(pulse.totalMarketCap).toBe(10_500);
    expect(pulse.totalVolume24h).toBe(585);
    // Weighted change excludes USDC: (300*10 + 100*-2 + 100*20) / 500 = 4800 / 500 = 9.6%.
    expect(pulse.weightedChange24h).toBeCloseTo(9.6, 6);
    expect(pulse.upCount).toBe(2);
    expect(pulse.downCount).toBe(1);
    expect(pulse.marks).toEqual(["up", "up", "down"]);

    const movers = biggestMovers(enriched);
    expect(movers.up.map((t) => t.symbol)).toEqual(["BONK", "SOL"]);
    expect(movers.down.map((t) => t.symbol)).toEqual(["JUP"]);

    // Category index for "token" weights SOL (300, +10% => 110) and JUP (100, -10% => 90).
    const tokenIdx = categoryIndex(enriched, "token");
    expect(tokenIdx.members.map((t) => t.symbol)).toEqual(["SOL", "JUP"]);
    expect(tokenIdx.change24h).toBeCloseTo((300 * 10 + 100 * -2) / 400, 6);
    expect(tokenIdx.spark24h).toHaveLength(25);
    expect(tokenIdx.spark24h?.[0]).toBeCloseTo(100, 6);
    // Weighted end: (300*110 + 100*90) / 400 = 42000 / 400 = 105.
    expect(tokenIdx.spark24h?.[24]).toBeCloseTo(105, 6);

    // Meme category has no sparkline24h -> spark24h stays null.
    const memeIdx = categoryIndex(enriched, "meme");
    expect(memeIdx.change24h).toBe(20);
    expect(memeIdx.spark24h).toBeNull();
  });
});

describe("bookmarks store", () => {
  it("returns the 3 default watchlist tokens safely on the server without window", () => {
    expect(DEFAULT_WATCHLIST_SYMBOLS).toEqual(["SOL", "USDT", "cbBTC"]);
    expect(DEFAULT_WATCHLIST_MINTS).toHaveLength(3);
    const ids = readBookmarks();
    expect(ids.size).toBe(3);
    for (const mint of DEFAULT_WATCHLIST_MINTS) {
      expect(ids.has(mint)).toBe(true);
    }
  });
});
