import type { UnixMs } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import manifest from "../../../app/manifest";
import robots from "../../../app/robots";
import sitemap from "../../../app/sitemap";
import { enrichTokens, type TokenMarketData } from "../../../lib/market/catalog";
import { PROVIDER_PROFILES } from "../../../lib/providers/catalog";
import { markup } from "../../../lib/ui/testing";
import type { MarketHealthWire } from "../../markets/health-types";
import { CategoryCards, planColumns } from "../CategoryCards";
import { MarketHealthPreview } from "../MarketHealthPreview";
import { TokenCard } from "../TokenCard";
import { TrustSection } from "../TrustSection";
import { AnnouncementBar } from "./AnnouncementBar";
import { BundleCards, buildBundles, bundleCompareHref, logoSize } from "./BundleCards";
import { CardRail } from "./CardRail";
import { buildCategoryRows } from "./category-panels";
import { computeSectorIndices, SectorIndexStrip } from "./SectorIndexStrip";

const UP_SPARK = Array.from({ length: 30 }, (_, i) => 100 + i * 0.6);
const DOWN_SPARK = Array.from({ length: 30 }, (_, i) => 120 - i * 0.5);

function sampleMarketRows(): TokenMarketData[] {
  const bySymbol = new Map(REVIEWED_TOKENS.map((token) => [token.symbol, token]));
  const observedAt = 1_740_000_000_000 as UnixMs;
  const rows: TokenMarketData[] = [];

  const add = (
    symbol: string,
    priceUsd: number,
    change24hPct: number,
    sparkline7d: readonly number[],
  ) => {
    const token = bySymbol.get(symbol);
    if (!token) return;
    rows.push({
      mint: token.mint,
      priceUsd,
      change1hPct: 0,
      change24hPct,
      change7dPct: change24hPct * 2,
      marketCapUsd: 1_000_000_000,
      volume24hUsd: 100_000_000,
      high24hUsd: priceUsd * 1.05,
      low24hUsd: priceUsd * 0.95,
      sparkline7d,
      observedAt,
    });
  };

  add("SOL", 180, 4.0, UP_SPARK);
  add("USDC", 1.0, 0.0, UP_SPARK);
  add("USDT", 1.002, 0.02, UP_SPARK);
  add("EURC", 1.09, 0.1, UP_SPARK);
  add("mSOL", 220, 4.4, UP_SPARK);
  add("JUP", 0.95, 8.0, UP_SPARK);
  add("RAY", 3.5, 4.0, UP_SPARK);
  add("JTO", 2.8, 2.0, UP_SPARK);
  add("PYTH", 0.42, -2.0, DOWN_SPARK);
  add("BONK", 0.000024, -6.0, DOWN_SPARK);
  add("WIF", 1.4, -2.0, DOWN_SPARK);
  add("AAPLx", 225, 1.5, UP_SPARK);
  add("MSFTx", 415, 2.5, UP_SPARK);
  add("GOOGLx", 185, 0.5, UP_SPARK);
  add("AMZNx", 210, 3.0, UP_SPARK);
  add("NVDAx", 135, 5.0, UP_SPARK);
  add("METAx", 590, 2.0, UP_SPARK);
  add("TSLAx", 340, -0.5, DOWN_SPARK);

  return rows;
}

describe("AnnouncementBar", () => {
  it("highlights live liquidity sources, links to providers, and has zero inline styles", () => {
    const html = markup(<AnnouncementBar />);

    expect(html).toContain(`${PROVIDER_PROFILES.length} live Solana liquidity sources`);
    expect(html).toContain("exact-bytes execution");
    expect(html).toContain('href="/explore?tab=providers"');
    expect(html).toContain('aria-label="Dismiss announcement"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("SectorIndexStrip", () => {
  it("computes equal-weighted 24h performance per Solana sector", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarketRows());
    const sectors = computeSectorIndices(tokens);

    expect(sectors.map((s) => s.label)).toEqual([
      "Core L1",
      "Stablecoins",
      "DeFi",
      "Liquid Staking",
      "Memecoins",
    ]);

    const byId = new Map(sectors.map((s) => [s.id, s]));
    expect(byId.get("core-l1")?.change24hPct).toBeCloseTo(4.0, 5);
    expect(byId.get("stablecoins")?.change24hPct).toBeCloseTo(0.01, 5);
    // DeFi equal-weighted: (8 + 4 + 2 - 2) / 4 = 3.0%
    expect(byId.get("defi")?.change24hPct).toBeCloseTo(3.0, 5);
    expect(byId.get("liquid-staking")?.change24hPct).toBeCloseTo(4.4, 5);
    // Memecoins equal-weighted: (-6 + -2) / 2 = -4.0%
    expect(byId.get("memecoins")?.change24hPct).toBeCloseTo(-4.0, 5);
  });

  it("fails closed to null when market changes are missing", () => {
    const unpriced = enrichTokens(REVIEWED_TOKENS);
    const sectors = computeSectorIndices(unpriced);

    for (const sector of sectors) {
      expect(sector.change24hPct).toBeNull();
      expect(sector.pricedCount).toBe(0);
    }

    const html = markup(<SectorIndexStrip tokens={unpriced} />);
    expect(html).toContain("Solana Sectors");
    expect(html).toContain("Core L1");
    expect(html).toContain("Liquid Staking");
    expect(html).toContain('href="/explore?cat=token"');
    expect(html).toContain('href="/explore?cat=stable"');
    expect(html).toContain('href="/explore?cat=lst"');
    expect(html).toContain('href="/explore?cat=meme"');
    expect(html).toContain("—");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("CardRail", () => {
  it("renders accessible Previous/Next EdgeArrows, labeled rail list, and zero inline styles", () => {
    const html = markup(
      <CardRail
        id="test-rail"
        title="Featured."
        lead="Scroll horizontally."
        noun="cards"
        foot="Note"
      >
        <li>Card one</li>
        <li>Card two</li>
      </CardRail>,
    );

    expect(html).toContain('id="test-rail"');
    expect(html).toContain("Featured.");
    expect(html).toContain("Scroll horizontally.");
    expect(html).toContain('aria-label="Previous cards"');
    expect(html).toContain('aria-label="Next cards"');
    expect(html).toContain('aria-label="Featured. horizontal list"');
    expect(html).toContain("Card one");
    expect(html).toContain("Note");
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("supports edge-placed and footer-placed arrows without inline styles", () => {
    const edgeHtml = markup(
      <CardRail id="edge-rail" title="Baskets" noun="baskets" arrows="edges">
        <li>Item</li>
      </CardRail>,
    );
    expect(edgeHtml).toContain('aria-label="Previous baskets"');
    expect(edgeHtml).toContain('aria-label="Next baskets"');
    expect(edgeHtml).not.toMatch(/ style\s*=/);

    const footHtml = markup(
      <CardRail id="foot-rail" title="Categories" noun="categories" arrows="foot">
        <li>Item</li>
      </CardRail>,
    );
    expect(footHtml).toContain('aria-label="Previous categories"');
    expect(footHtml).toContain('aria-label="Next categories"');
    expect(footHtml).not.toMatch(/ style\s*=/);
  });
});

describe("CategoryCards, TokenCard, and TrustSection", () => {
  it("alternates full-height market cards and half-height tile pairs in planColumns", () => {
    const cols = planColumns(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(cols).toEqual([
      { big: "a" },
      { pair: ["d", "e"] },
      { big: "b" },
      { pair: ["f", "g"] },
      { big: "c" },
      { big: "h" },
    ]);
  });

  it("renders CategoryCards rail with all 8 real categories and skips EURC in $1 peg watch", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarketRows());
    const rows = buildCategoryRows(tokens);
    expect(rows).toHaveLength(8);
    const stableRow = rows.find((r) => r.id === "stable");
    expect(stableRow?.standouts).toEqual({
      kind: "peg",
      furthest: { symbol: "USDT", change: expect.closeTo(0.2, 5) },
    });

    const html = markup(<CategoryCards tokens={tokens} />);
    for (const s of [
      'id="rail-types"',
      "Shop by category.",
      "Every kind of token, one tap away.",
      'aria-label="Next types"',
      "Market cap",
      "Volume 24h",
      "Best",
      "Worst",
      "Furthest from $1",
      ...["token", "stable", "wrapped", "lst", "meme", "stock", "fund", "commodity"].map(
        (id) => `href="/explore?cat=${id}"`,
      ),
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders TokenCard with 40px logo, verified badge, price, meta row, and DotSpark", () => {
    const sol = enrichTokens(REVIEWED_TOKENS, sampleMarketRows()).find((t) => t.symbol === "SOL");
    expect(sol).toBeDefined();
    if (!sol) return;
    const html = markup(<TokenCard token={sol} />);

    for (const s of [
      'href="/t/SOL"',
      "$180.00",
      "verified-badge.png",
      'aria-label="Remove SOL from watchlist"',
      "M6 4h12a1 1 0 0 1 1 1v15.5l-7-4.5-7 4.5V5a1 1 0 0 1 1-1z",
      'role="img"',
    ]) {
      expect(html).toContain(s);
    }
    expect(html.indexOf("MCap")).toBeLessThan(html.indexOf(" holders"));
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("renders TrustSection with 4 editorial pillars, icons, and links", () => {
    const html = markup(<TrustSection providerCount={15} />);

    expect(html).toContain("Built to be relied on");
    expect(html).toContain("15 aggregators, AMMs, and RFQ market makers");
    expect(html).toContain('href="/explore?tab=providers"');
    expect(html).toContain('href="/methodology"');
    expect(html).toContain('href="/faq?topic=safety"');
    expect(html).toContain('href="/faq?topic=fees"');
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("BundleCards", () => {
  it("scales constituent logos largest in the center and tapers toward edges", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => logoSize(i, 7))).toEqual([35, 35, 47, 60, 47, 35, 35]);
    expect([0, 1, 2, 3, 4].map((i) => logoSize(i, 5))).toEqual([35, 47, 60, 47, 35]);
    expect([0, 1, 2].map((i) => logoSize(i, 3))).toEqual([47, 60, 47]);
  });

  it("builds Mag 7 bundle first, then equal-weight top-5 baskets per non-stable category", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarketRows());
    const bundles = buildBundles(tokens);

    expect(bundles.map((b) => b.title)).toEqual([
      "Mag 7 bundle",
      "Token bundle",
      "Wrapped bundle",
      "LST bundle",
      "Meme bundle",
      "Stock bundle",
      "Fund bundle",
    ]);

    // Mag 7 equal-weighted: (1.5 + 2.5 + 0.5 + 3.0 + 5.0 + 2.0 - 0.5) / 7 = 2.0%
    expect(bundles[0]?.href).toBe("/explore?tab=bundles#bundle-mag7");
    expect(bundles[0]?.members.map((m) => m.symbol)).toEqual([
      "AAPLx",
      "MSFTx",
      "GOOGLx",
      "AMZNx",
      "NVDAx",
      "METAx",
      "TSLAx",
    ]);
    expect(bundles[0]?.change24hPct).toBeCloseTo(2.0, 5);
    expect(bundles[0]?.spark24h).not.toBeNull();

    // Token bundle (top 5 priced: SOL 4, JUP 8, RAY 4, JTO 2, PYTH -2 => avg 3.2%)
    expect(bundles[1]?.href).toBe("/explore?tab=bundles#bundle-token");
    expect(bundles[1]?.members).toHaveLength(5);
    expect(bundles[1]?.change24hPct).toBeCloseTo(3.2, 5);

    // Meme bundle (BONK -6, WIF -2 => avg -4.0%)
    const meme = bundles.find((b) => b.id === "meme");
    expect(meme?.href).toBe("/explore?tab=bundles#bundle-meme");
    expect(meme?.change24hPct).toBeCloseTo(-4.0, 5);

    expect(bundleCompareHref(["SOL", "USDC"])).toBe("/compare?tokens=SOL,USDC");
  });

  it("renders single-link logos-only bundle cards inside CardRail with See bundle footer", () => {
    const tokens = enrichTokens(REVIEWED_TOKENS, sampleMarketRows());
    const html = markup(<BundleCards tokens={tokens} />);

    for (const s of [
      'id="rail-bundles"',
      "Bundles.",
      "A whole basket in one checkout.",
      "Mag 7 bundle",
      "7 tokens",
      "24 Hours price",
      "See bundle ›",
      'href="/explore?tab=bundles#bundle-mag7"',
      'aria-label="Next bundles"',
      ...["Token", "Wrapped", "LST", "Meme", "Stock"].map((n) => `${n} bundle`),
      ...["token", "wrapped", "lst", "meme", "stock"].map(
        (n) => `href="/explore?tab=bundles#bundle-${n}"`,
      ),
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain('href="/t/SOL"');
    expect(html).not.toContain("Compare basket");
    expect(html).not.toMatch(/ style\s*=/);
  });
});

describe("PWA manifest, robots, and sitemap", () => {
  it("generates a standalone Pennysia manifest with the SVG icon", () => {
    const data = manifest();
    expect(data.short_name).toBe("Pennysia");
    expect(data.start_url).toBe("/");
    expect(data.display).toBe("standalone");
    expect(data.icons).toEqual([{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }]);
  });

  it("allows public pages and disallows /api/ and /internal/ in robots.txt", () => {
    const data = robots();
    const rules = Array.isArray(data.rules) ? data.rules : [data.rules];
    expect(rules[0]?.allow).toBe("/");
    expect(rules[0]?.disallow).toEqual(["/api/", "/internal/", "/admin/"]);
    expect(data.sitemap).toContain("/sitemap.xml");
  });

  it("lists static routes, reviewed tokens, categories, and providers in sitemap.xml", () => {
    const entries = sitemap();
    const urls = new Set(entries.map((entry) => entry.url));

    for (const path of ["/", "/explore", "/compare"]) {
      expect(urls.has(`https://pennysia.com${path}`)).toBe(true);
    }
    expect(urls.has("https://pennysia.com/markets")).toBe(false);
    expect(urls.has("https://pennysia.com/screener")).toBe(false);
    expect(urls.has("https://pennysia.com/report")).toBe(false);
    expect(urls.has("https://pennysia.com/swap")).toBe(false);

    for (const token of REVIEWED_TOKENS) {
      expect(urls.has(`https://pennysia.com/t/${encodeURIComponent(token.symbol)}`)).toBe(true);
    }
    for (const provider of PROVIDER_PROFILES) {
      expect(urls.has(`https://pennysia.com/providers/${encodeURIComponent(provider.id)}`)).toBe(
        true,
      );
    }
  });
});

function sampleHealth(): MarketHealthWire {
  const tok = (id: string, symbol: string, pct: number, mcap: number, sub: string) => ({
    id,
    symbol,
    name: symbol,
    logoUrl: null,
    priceUsd: 100,
    change1hPct: 0.2,
    change24hPct: pct,
    change7dPct: pct,
    marketCapUsd: mcap,
    volume24hUsd: mcap * 0.1,
    athChangePct: -10,
    tradeHref: `/t/${symbol}`,
    hasPerp: true,
    submarketId: sub,
    submarketName: sub,
    industryId: "l1",
  });
  const sec = (id: string, name: string, pct: number, mcap: number) => ({
    id,
    name,
    industryId: "l1",
    industryName: "L1",
    marketCapUsd: mcap,
    change24hPct: pct,
    volume24hUsd: mcap * 0.1,
    top3Logos: [] as readonly string[],
  });
  return {
    scope: "global",
    industry: null,
    submarket: null,
    submarketName: null,
    observedAt: 1_740_000_000_000,
    source: "coingecko",
    macro: {
      totalMarketCapUsd: 2.8e12,
      totalVolume24hUsd: 110e9,
      marketCapChange24hPct: 1.4,
      btcDominancePct: 56,
      ethDominancePct: 12,
      solDominancePct: 4.1,
      activeCryptocurrencies: 15_000,
      defiMarketCapUsd: 95e9,
      defiDominancePct: 3.4,
    },
    benchmarks: (
      [
        ["btc", "BTC", 1.9],
        ["eth", "ETH", 0.4],
        ["sol", "SOL", 1.3],
      ] as const
    ).map(([id, symbol, change24hPct]) => ({
      id,
      symbol,
      name: symbol,
      priceUsd: 100,
      change24hPct,
      tradeHref: null,
    })),
    industries: [],
    sectors: [
      sec("layer-1", "Layer 1 (L1)", 2.4, 2e12),
      sec("decentralized-finance-defi", "DeFi", -1.8, 95e9),
      sec("real-world-assets-rwa", "Real World Assets", 3.6, 40e9),
    ],
    breadth: {
      upCount: 91,
      downCount: 72,
      flatCount: 4,
      totalCount: 167,
      nearAthCount: 50,
      nearLowCount: 90,
      bigGainersCount: 12,
      bigLosersCount: 8,
    },
    mapGroups: [
      {
        ...sec("layer-1", "Layer 1 (L1)", 2.4, 2e12),
        tokens: [
          tok("btc", "BTC", 1.9, 1.8e12, "layer-1"),
          tok("sol", "SOL", 1.3, 88e9, "layer-1"),
        ],
      },
      {
        ...sec("decentralized-finance-defi", "DeFi", -1.8, 95e9),
        tokens: [tok("jup", "JUP", -2.1, 2.6e9, "decentralized-finance-defi")],
      },
    ],
    watchlist: [],
    gainers: [],
    losers: [],
    mostActive: [],
  };
}

describe("MarketHealthPreview", () => {
  it("renders compact treemap tiles, breadth, sector deep-links, and zero inline styles", () => {
    const html = markup(<MarketHealthPreview initialHealth={sampleHealth()} />);
    for (const s of [
      "Market health.",
      "BTC",
      "+1.90%",
      "SOL",
      "91",
      "72",
      "Near ATH 50",
      "Near 24h low 90",
      'href="/explore?tab=markets"',
      'href="/explore?tab=markets&amp;submarket=real-world-assets-rwa"',
      'href="/explore?tab=markets&amp;submarket=layer-1"',
      'href="/explore?tab=markets&amp;submarket=decentralized-finance-defi"',
      "Open full map →",
      "Expand full terminal →",
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });

  it("fails closed without fake figures when source is null", () => {
    const html = markup(
      <MarketHealthPreview initialHealth={{ ...sampleHealth(), source: null }} />,
    );
    expect(html).toContain("Market health.");
    expect(html).toContain('href="/explore?tab=markets"');
    expect(html).not.toContain("Near ATH 50");
    expect(html).not.toMatch(/ style\s*=/);
  });
});
