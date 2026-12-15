/**
 * Pure Macro Cycle classification & Catalyst-to-Flow Solana Sector Rotation logic.
 * Cross-references CoinGecko `trending.categories`, AI `insights`, and live Solana perp funding.
 * Fails closed: sectors with no matching perp markets return `avgFundingHourlyBps: null` (`"spot_only"`).
 */
import type { TrendingCategory } from "@upb/coingecko/endpoints/intelligence";
import type { GlobalChartPoint, MarketInsight } from "@upb/coingecko/endpoints/macro-insights";
import type {
  FearGreedRegime,
  PerpVenueBatchLike,
  SectorFundingRegime,
  SectorRotationEntry,
  SectorTrendingMatch,
} from "./macro-regime-types";

const CROWDED_LONG_HOURLY_BPS = 0.15;
const NEGATIVE_CARRY_HOURLY_BPS = -0.05;

interface SectorDefinition {
  readonly categoryId: string;
  readonly label: string;
  readonly symbols: readonly string[];
  readonly keywords: readonly string[];
}

export const SOLANA_SECTOR_DEFINITIONS: readonly SectorDefinition[] = [
  {
    categoryId: "token",
    label: "Token",
    symbols: [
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
    ],
    keywords: [
      "solana",
      "defi",
      "decentralized finance",
      "dex",
      "decentralized exchange",
      "layer 1",
      "smart contract",
      "depin",
      "oracle",
      "jupiter",
      "raydium",
      "jito",
      "pyth",
    ],
  },
  {
    categoryId: "meme",
    label: "Meme",
    symbols: [
      "BONK",
      "WIF",
      "TRUMP",
      "PENGU",
      "FARTCOIN",
      "POPCAT",
      "MEW",
      "PNUT",
      "MOODENG",
      "SPX",
    ],
    keywords: [
      "meme",
      "solana meme",
      "dog-themed",
      "cat-themed",
      "pump.fun",
      "bonk",
      "wif",
      "pengu",
    ],
  },
  {
    categoryId: "lst",
    label: "LST",
    symbols: ["MSOL", "JITOSOL", "JUPSOL", "BNSOL", "DSOL", "INF", "BSOL"],
    keywords: ["liquid staking", "staking", "restaking", "lst", "jitosol", "msol"],
  },
  {
    categoryId: "wrapped",
    label: "Wrapped",
    symbols: ["BTC", "CBBTC", "WBTC", "ETH", "WETH", "ZEC", "HYPE"],
    keywords: ["bitcoin", "ethereum", "wrapped", "bridged", "hyperliquid", "btc", "eth"],
  },
  {
    categoryId: "mag7",
    label: "Mag 7",
    symbols: [
      "AAPLX",
      "MSFTX",
      "GOOGLX",
      "AMZNX",
      "NVDAX",
      "METAX",
      "TSLAX",
      "NVDA",
      "TSLA",
      "AMZN",
    ],
    keywords: [
      "tokenized stock",
      "xstock",
      "equities",
      "nvidia",
      "tesla",
      "apple",
      "ai agents",
      "artificial intelligence",
    ],
  },
  {
    categoryId: "stock",
    label: "Stock",
    symbols: [
      "AAPLX",
      "MSFTX",
      "GOOGLX",
      "AMZNX",
      "NVDAX",
      "METAX",
      "TSLAX",
      "CRCLX",
      "MSTRX",
      "NVDA",
      "TSLA",
      "AMD",
    ],
    keywords: ["tokenized stock", "xstock", "rwa", "real world assets", "equities", "stocks"],
  },
  {
    categoryId: "fund",
    label: "Fund",
    symbols: ["SPYX", "QQQX", "BUIDL", "USTB", "OUSG"],
    keywords: ["tokenized etf", "treasury", "rwa", "real world assets", "fund", "etf"],
  },
  {
    categoryId: "commodity",
    label: "Commodity",
    symbols: ["GLDX", "PAXG", "XAUT", "XAUT0", "XAUM", "SLVON"],
    keywords: ["gold", "silver", "commodity", "commodities", "tokenized gold", "precious metals"],
  },
];

export function classifyFearGreedRegime(value: number | null): FearGreedRegime | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value <= 24) return "extreme_fear";
  if (value <= 44) return "fear";
  if (value <= 55) return "neutral";
  if (value <= 74) return "greed";
  return "extreme_greed";
}

export function classifyFundingRegime(avgHourlyBps: number | null): SectorFundingRegime {
  if (avgHourlyBps === null || !Number.isFinite(avgHourlyBps)) return "spot_only";
  if (avgHourlyBps >= CROWDED_LONG_HOURLY_BPS) return "crowded_long";
  if (avgHourlyBps <= NEGATIVE_CARRY_HOURLY_BPS) return "negative_carry";
  return "neutral";
}

export function normalizePerpBaseSymbol(raw: string): string {
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/[-/](USD|USDC|USDT|PERP)$/u, "")
    .replace(/-PERP$/u, "");
  if (/^(1000|10000|K)[A-Z]{2,}$/u.test(upper)) {
    return upper.replace(/^(10000|1000|K)/u, "");
  }
  return upper;
}

export function computeChange30dPct(points: readonly GlobalChartPoint[]): number | null {
  const first = points[0]?.value;
  const last = points.at(-1)?.value;
  if (
    first === undefined ||
    last === undefined ||
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first <= 0
  ) {
    return null;
  }
  return Number((((last - first) / first) * 100).toFixed(2));
}

function buildSymbolFundingMap(batches: readonly PerpVenueBatchLike[]): Map<string, number> {
  const sums = new Map<string, { sum: number; count: number }>();
  for (const batch of batches) {
    if (!batch.ok) continue;
    for (const m of batch.markets) {
      if (m.fundingRateHourlyBps === null || !Number.isFinite(m.fundingRateHourlyBps)) continue;
      const sym = normalizePerpBaseSymbol(m.symbol);
      if (sym.length === 0) continue;
      const acc = sums.get(sym) ?? { sum: 0, count: 0 };
      acc.sum += m.fundingRateHourlyBps;
      acc.count += 1;
      sums.set(sym, acc);
    }
  }
  const bySymbol = new Map<string, number>();
  for (const [sym, acc] of sums) {
    if (acc.count > 0) bySymbol.set(sym, acc.sum / acc.count);
  }
  return bySymbol;
}

function findTrendingMatch(
  def: SectorDefinition,
  categories: readonly TrendingCategory[],
): SectorTrendingMatch | null {
  for (const cat of categories) {
    const text = `${cat.id} ${cat.name}`.toLowerCase();
    if (def.keywords.some((kw) => text.includes(kw))) {
      return { id: cat.id, name: cat.name, change24hPct: cat.change24hPct };
    }
  }
  return null;
}

function findCatalystInsight(
  def: SectorDefinition,
  insights: readonly MarketInsight[],
): MarketInsight | null {
  const symbolNeedles = def.symbols.map((s) => s.toLowerCase());
  for (const item of insights) {
    const text = `${item.title} ${item.description} ${item.relatedCoinIds.join(" ")}`.toLowerCase();
    if (
      def.keywords.some((kw) => text.includes(kw)) ||
      symbolNeedles.some((sym) => sym.length >= 3 && text.includes(sym))
    ) {
      return item;
    }
  }
  return null;
}

export function buildSectorRotation(
  trendingCategories: readonly TrendingCategory[],
  insights: readonly MarketInsight[],
  perpBatches: readonly PerpVenueBatchLike[],
): readonly SectorRotationEntry[] {
  const fundingBySymbol = buildSymbolFundingMap(perpBatches);
  return SOLANA_SECTOR_DEFINITIONS.map((def) => {
    const matchedFunding: number[] = [];
    for (const sym of def.symbols) {
      const rate = fundingBySymbol.get(sym);
      if (rate !== undefined && Number.isFinite(rate)) matchedFunding.push(rate);
    }
    const avgFundingHourlyBps =
      matchedFunding.length > 0
        ? Number((matchedFunding.reduce((a, b) => a + b, 0) / matchedFunding.length).toFixed(4))
        : null;
    const annualizedFundingPct =
      avgFundingHourlyBps !== null
        ? Number(((avgFundingHourlyBps * 24 * 365) / 100).toFixed(2))
        : null;
    const matchedTrendingCategory = findTrendingMatch(def, trendingCategories);
    const catalyst = findCatalystInsight(def, insights);
    return {
      categoryId: def.categoryId,
      label: def.label,
      trending: matchedTrendingCategory !== null,
      matchedTrendingCategory,
      catalystHeadline: catalyst?.title ?? null,
      catalystPostedAt: catalyst?.postedAt ?? null,
      avgFundingHourlyBps,
      annualizedFundingPct,
      fundingRegime: classifyFundingRegime(avgFundingHourlyBps),
      perpMarketCount: matchedFunding.length,
    };
  });
}
