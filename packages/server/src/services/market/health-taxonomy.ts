/**
 * Macro industry taxonomy and Solana submarket classification for `GET /api/v1/market/health`.
 */
import type { CategorySector } from "@upb/coingecko/endpoints/intelligence-feed";
import type { HealthIndustryGroup, HealthMapGroup, HealthSectorRow } from "./health-types";

export interface IndustryDef {
  readonly id: string;
  readonly name: string;
  readonly categories: readonly string[];
}

export interface SliceDef {
  readonly categoryId: string;
  readonly name: string;
  readonly industryId: string;
}

export const MACRO_INDUSTRIES: readonly IndustryDef[] = [
  { id: "layer1", name: "Layer 1", categories: ["layer-1", "smart-contract-platform"] },
  {
    id: "defi",
    name: "DeFi",
    categories: [
      "decentralized-finance-defi",
      "decentralized-exchange",
      "liquid-staking-tokens",
      "perpetuals",
    ],
  },
  { id: "ai-depin", name: "AI & DePIN", categories: ["artificial-intelligence", "depin"] },
  {
    id: "rwa-stocks",
    name: "RWA & Stocks",
    categories: ["real-world-assets-rwa", "tokenized-stock"],
  },
  { id: "memes", name: "Memes", categories: ["meme-token", "solana-meme-coins"] },
  { id: "stablecoins", name: "Stablecoins", categories: ["stablecoins"] },
  { id: "solana", name: "Solana", categories: ["solana-ecosystem"] },
  { id: "gaming", name: "Gaming", categories: ["gaming", "metaverse"] },
];

/** Ordered by deduplication specificity so DOGE->Memes, TAO->AI, ONDO->RWA, USDT->Stablecoins. */
export const GLOBAL_PRIMARY_SLICES: readonly SliceDef[] = [
  { categoryId: "stablecoins", name: "Stablecoins", industryId: "stablecoins" },
  { categoryId: "real-world-assets-rwa", name: "RWA", industryId: "rwa-stocks" },
  { categoryId: "meme-token", name: "Memes", industryId: "memes" },
  { categoryId: "artificial-intelligence", name: "AI & DePIN", industryId: "ai-depin" },
  { categoryId: "decentralized-finance-defi", name: "DeFi", industryId: "defi" },
  { categoryId: "layer-1", name: "Layer 1", industryId: "layer1" },
];

const SOLANA_TOKEN_SLICE: SliceDef = {
  categoryId: "solana-token",
  name: "Token",
  industryId: "solana",
};

export const SOLANA_SUBMARKETS: readonly SliceDef[] = [
  SOLANA_TOKEN_SLICE,
  { categoryId: "solana-wrapped", name: "Wrapped", industryId: "layer1" },
  { categoryId: "solana-lst", name: "LST", industryId: "defi" },
  { categoryId: "solana-meme-coins", name: "Meme", industryId: "memes" },
  { categoryId: "tokenized-stock", name: "Stock", industryId: "rwa-stocks" },
  { categoryId: "solana-fund", name: "Fund", industryId: "rwa-stocks" },
  { categoryId: "solana-commodity", name: "Commodity", industryId: "rwa-stocks" },
  { categoryId: "stablecoins", name: "Stablecoin", industryId: "stablecoins" },
];

const SOLANA_SLICE_BY_ID = new Map(SOLANA_SUBMARKETS.map((s) => [s.categoryId, s]));

const STABLE_SYMS = new Set(
  "USDC USDT PYUSD USDG USD1 USDS EURC CASH JUPUSD USDE SUSDE FDUSD DAI USYC AUSD USX USDY UXD USDH USDP TUSD FRAX GUSD LUSD CRVUSD RLUSD EURS AGEUR GYEN ZUSD".split(
    " ",
  ),
);

/** Returns true when a symbol/name represents a fiat-pegged stablecoin. */
export function isStablecoinToken(symbol: string, name = ""): boolean {
  const sym = symbol.trim().toUpperCase();
  if (STABLE_SYMS.has(sym)) return true;
  const lower = name.trim().toLowerCase();
  if (lower.includes("stablecoin")) return true;
  return sym.includes("USD") && (lower.includes("dollar") || lower.includes("usd"));
}
const WRAPPED_SYMS = new Set(["CBBTC", "WBTC", "ETH", "WETH", "ZEC", "HYPE", "TBTC", "ZBTC"]);
const COMMODITY_SYMS = new Set(["PAXG", "XAUT", "GLDX", "SLVX", "KAG", "KAU", "XAUM", "GLD"]);
const FUND_SYMS = new Set(["SPYX", "QQQX", "OUSG", "USDY", "TBILL", "BUIDL", "ACRED", "VBILL"]);
const RWA_SYMS = new Set([
  "AAPLX",
  "MSFTX",
  "GOOGLX",
  "AMZNX",
  "NVDAX",
  "METAX",
  "TSLAX",
  "CRCLX",
  "MSTRX",
  "GMEX",
  "NVDA",
  "TSLA",
  "AMZN",
  "AMD",
  "SKHY",
  "TTWO",
  "SPCX",
  "COINX",
  "HOODX",
  "PLTRX",
  "MCDX",
  "KOX",
]);
const LST_SYMS = new Set([
  "MSOL",
  "JITOSOL",
  "JUPSOL",
  "BNSOL",
  "DSOL",
  "INF",
  "BSOL",
  "BBSOL",
  "HSOL",
  "PSOL",
  "VSOL",
  "HUBSOL",
  "DFDV",
  "STSOL",
]);
const MEME_SYMS = new Set([
  "BONK",
  "WIF",
  "PENGU",
  "FARTCOIN",
  "TRUMP",
  "POPCAT",
  "MEW",
  "BOME",
  "PNUT",
  "SPX",
  "GIGA",
  "MOODENG",
  "USELESS",
  "JELLYJELLY",
  "AI16Z",
  "ACT",
  "GOAT",
  "FWOG",
  "MELANIA",
  "VINE",
  "CHILLGUY",
]);

export function classifySolanaSubmarket(symbol: string, name: string): SliceDef {
  const sym = symbol.toUpperCase();
  const lower = name.toLowerCase();
  const get = (id: string): SliceDef => SOLANA_SLICE_BY_ID.get(id) ?? SOLANA_TOKEN_SLICE;
  if (COMMODITY_SYMS.has(sym) || lower.includes("gold") || lower.includes("silver")) {
    return get("solana-commodity");
  }
  if (FUND_SYMS.has(sym) || lower.includes("etf") || lower.includes("treasury fund")) {
    return get("solana-fund");
  }
  if (isStablecoinToken(sym, name)) return get("stablecoins");
  if (RWA_SYMS.has(sym) || (sym.endsWith("X") && lower.includes("xstock"))) {
    return get("tokenized-stock");
  }
  if (WRAPPED_SYMS.has(sym) || lower.includes("wrapped")) return get("solana-wrapped");
  if (LST_SYMS.has(sym) || lower.includes("staked sol")) return get("solana-lst");
  if (
    MEME_SYMS.has(sym) ||
    lower.includes("meme") ||
    lower.includes("dog") ||
    lower.includes("cat")
  ) {
    return get("solana-meme-coins");
  }
  return SOLANA_TOKEN_SLICE;
}

export function isStockLikeSymbol(symbol: string): boolean {
  const sym = symbol.toUpperCase();
  return sym.endsWith("X") || RWA_SYMS.has(sym);
}

export function isKnownIndustry(id: string): boolean {
  return MACRO_INDUSTRIES.some((ind) => ind.id === id);
}

export function industryForCategory(categoryId: string): { id: string; name: string } {
  for (const ind of MACRO_INDUSTRIES) {
    if (ind.categories.includes(categoryId)) return { id: ind.id, name: ind.name };
  }
  return { id: "other", name: "Other" };
}

export function humanizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter((p) => p.length > 0)
    .map((p) => p.slice(0, 1).toUpperCase() + p.slice(1))
    .join(" ");
}

export function buildIndustriesAndSectors(categories: readonly CategorySector[]): {
  industries: HealthIndustryGroup[];
  sectors: HealthSectorRow[];
} {
  const byId = new Map<string, CategorySector>();
  for (const c of categories) byId.set(c.id, c);

  const industries: HealthIndustryGroup[] = [];
  const curatedSectors: HealthSectorRow[] = [];
  const seen = new Set<string>();

  for (const ind of MACRO_INDUSTRIES) {
    const subs: HealthSectorRow[] = [];
    for (const slug of ind.categories) {
      const match = byId.get(slug);
      if (match === undefined) continue;
      seen.add(slug);
      const row: HealthSectorRow = {
        id: match.id,
        name: match.name,
        industryId: ind.id,
        industryName: ind.name,
        marketCapUsd: match.marketCapUsd,
        change24hPct: match.change24hPct,
        volume24hUsd: match.volume24hUsd,
        top3Logos: match.top3Logos,
      };
      subs.push(row);
      curatedSectors.push(row);
    }
    const primary = subs[0];
    if (primary === undefined) continue;
    const capSum = subs.reduce((acc, s) => acc + (s.marketCapUsd ?? 0), 0);
    const volSum = subs.reduce((acc, s) => acc + (s.volume24hUsd ?? 0), 0);
    industries.push({
      id: ind.id,
      name: ind.name,
      marketCapUsd: primary.marketCapUsd ?? (capSum > 0 ? capSum : null),
      change24hPct: primary.change24hPct,
      volume24hUsd: primary.volume24hUsd ?? (volSum > 0 ? volSum : null),
      submarkets: subs,
    });
  }

  const sectors = curatedSectors
    .filter((s) => s.change24hPct !== null)
    .sort((a, b) => (b.marketCapUsd ?? 0) - (a.marketCapUsd ?? 0))
    .slice(0, 12);

  if (sectors.length < 8) {
    for (const c of categories) {
      if (sectors.length >= 12) break;
      if (seen.has(c.id) || c.change24hPct === null || (c.marketCapUsd ?? 0) < 100_000_000) {
        continue;
      }
      seen.add(c.id);
      const parent = industryForCategory(c.id);
      sectors.push({
        id: c.id,
        name: c.name,
        industryId: parent.id,
        industryName: parent.name,
        marketCapUsd: c.marketCapUsd,
        change24hPct: c.change24hPct,
        volume24hUsd: c.volume24hUsd,
        top3Logos: c.top3Logos,
      });
    }
  }
  return { industries, sectors };
}

export function sectorsFromGroups(groups: readonly HealthMapGroup[]): HealthSectorRow[] {
  const indName = new Map(MACRO_INDUSTRIES.map((i) => [i.id, i.name]));
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    industryId: g.industryId,
    industryName: indName.get(g.industryId) ?? "Market",
    marketCapUsd: g.marketCapUsd > 0 ? g.marketCapUsd : null,
    change24hPct: g.change24hPct,
    volume24hUsd: g.volume24hUsd > 0 ? g.volume24hUsd : null,
    top3Logos: g.tokens
      .map((t) => t.logoUrl)
      .filter((u): u is string => u !== null)
      .slice(0, 3),
  }));
}
