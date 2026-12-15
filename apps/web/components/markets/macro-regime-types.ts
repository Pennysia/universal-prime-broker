/**
 * Client wire types, validators, formatting helpers, and pure SVG dual-series math
 * for `GET /api/v1/market/macro-regime`.
 */
import { DASH } from "@upb/core/format";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export type FearGreedRegime = "extreme_fear" | "fear" | "neutral" | "greed" | "extreme_greed";
export type SectorFundingRegime = "crowded_long" | "neutral" | "negative_carry" | "spot_only";

export interface MacroInsightWire {
  readonly title: string;
  readonly description: string;
  readonly relatedCoinIds: readonly string[];
  readonly postedAt: number | null;
}

export interface FearGreedPointWire {
  readonly ts: number;
  readonly value: number;
  readonly sentiment: string;
}

export interface GlobalCapPointWire {
  readonly ts: number;
  readonly value: number;
}

export interface TrendingCategoryWire {
  readonly id: string;
  readonly name: string;
  readonly marketCapUsd: number | null;
  readonly change24hPct: number | null;
  readonly volume24hUsd: number | null;
}

export interface DefiPulseWire {
  readonly defiMarketCapUsd: number | null;
  readonly tradingVolume24hUsd: number | null;
  readonly defiDominancePct: number | null;
  readonly topCoinName: string | null;
  readonly observedAt: number;
}

export interface SectorRotationWire {
  readonly categoryId: string;
  readonly label: string;
  readonly trending: boolean;
  readonly matchedTrendingCategory: {
    readonly id: string;
    readonly name: string;
    readonly change24hPct: number | null;
  } | null;
  readonly catalystHeadline: string | null;
  readonly catalystPostedAt: number | null;
  readonly avgFundingHourlyBps: number | null;
  readonly annualizedFundingPct: number | null;
  readonly fundingRegime: SectorFundingRegime;
  readonly perpMarketCount: number;
}

export interface MacroRegimeWire {
  readonly insights: {
    readonly items: readonly MacroInsightWire[];
    readonly observedAt: number | null;
    readonly reason: string | null;
  };
  readonly fearGreed: {
    readonly days: "30";
    readonly points: readonly FearGreedPointWire[];
    readonly latest: FearGreedPointWire | null;
    readonly regime: FearGreedRegime | null;
    readonly observedAt: number | null;
    readonly reason: string | null;
  };
  readonly marketCap: {
    readonly days: "30";
    readonly points: readonly GlobalCapPointWire[];
    readonly volumes: readonly GlobalCapPointWire[];
    readonly change30dPct: number | null;
    readonly observedAt: number | null;
    readonly reason: string | null;
  };
  readonly defi: DefiPulseWire | null;
  readonly trendingCategories: readonly TrendingCategoryWire[];
  readonly sectorRotation: readonly SectorRotationWire[];
  readonly observedAt: number;
  readonly source: "coingecko" | null;
}

export function isMacroRegimeWire(v: unknown): v is MacroRegimeWire {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r["observedAt"] === "number" &&
    typeof r["insights"] === "object" &&
    r["insights"] !== null &&
    typeof r["fearGreed"] === "object" &&
    r["fearGreed"] !== null &&
    typeof r["marketCap"] === "object" &&
    r["marketCap"] !== null &&
    Array.isArray(r["trendingCategories"]) &&
    Array.isArray(r["sectorRotation"])
  );
}

const FEAR_GREED_LABELS: Readonly<Record<FearGreedRegime, string>> = {
  extreme_fear: "Extreme Fear",
  fear: "Fear",
  neutral: "Neutral",
  greed: "Greed",
  extreme_greed: "Extreme Greed",
};

export function fearGreedRegimeLabel(regime: FearGreedRegime | null): string {
  return regime === null ? DASH : FEAR_GREED_LABELS[regime];
}

const FUNDING_REGIME_LABELS: Readonly<Record<SectorFundingRegime, string>> = {
  crowded_long: "Crowded long",
  neutral: "Neutral",
  negative_carry: "Negative carry",
  spot_only: "Spot only",
};

export function fundingRegimeLabel(regime: SectorFundingRegime): string {
  return FUNDING_REGIME_LABELS[regime];
}

export function formatFundingHourlyBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  const sign = bps > 0 ? "+" : bps < 0 ? "−" : "";
  return `${sign}${Math.abs(bps).toFixed(2)} bps/h`;
}

export function macroReasonMessage(reason: string | null, subject: string): string {
  if (reason === "analyst_tier_required") {
    return `${subject} requires a CoinGecko Analyst tier API key.`;
  }
  if (reason === "rate_limited" || reason === "budget") {
    return `${subject} is temporarily rate-limited. Retrying shortly.`;
  }
  return `${subject} is temporarily unavailable.`;
}

const COINGECKO_ID_TO_SYMBOL: Readonly<Record<string, string>> = (() => {
  const map: Record<string, string> = {
    bitcoin: "cbBTC",
    ethereum: "ETH",
    solana: "SOL",
    "jupiter-exchange-solana": "JUP",
    "jito-governance-token": "JTO",
    "pyth-network": "PYTH",
    raydium: "RAY",
    orca: "ORCA",
    kamino: "KMNO",
    bonk: "BONK",
    dogwifcoin: "WIF",
    "pudgy-penguins": "PENGU",
    fartcoin: "FARTCOIN",
    "official-trump": "TRUMP",
    hyperliquid: "HYPE",
    msol: "mSOL",
    "jito-staked-sol": "JitoSOL",
  };
  for (const t of REVIEWED_TOKENS) {
    if (typeof t.coingeckoId === "string" && t.coingeckoId.length > 0) {
      map[t.coingeckoId] = t.symbol;
    }
  }
  return map;
})();

export function resolveInsightCoinLink(coinId: string): {
  readonly label: string;
  readonly href: string | null;
} {
  const key = coinId.trim().toLowerCase();
  const sym = COINGECKO_ID_TO_SYMBOL[key];
  if (sym !== undefined) {
    return { label: sym, href: `/t/${encodeURIComponent(sym)}` };
  }
  const clean = coinId.replace(/-/g, " ").trim();
  const label = clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
  return { label, href: null };
}

export interface DualSeriesGeometry {
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly plotTop: number;
  readonly plotBottom: number;
  readonly mcapLinePath: string | null;
  readonly mcapAreaPath: string | null;
  readonly fgLinePath: string | null;
  readonly mcapMin: number | null;
  readonly mcapMax: number | null;
  readonly fgLatestDot: { readonly x: number; readonly y: number } | null;
  readonly mcapLatestDot: { readonly x: number; readonly y: number } | null;
}

const VIEW_W = 640;
const VIEW_H = 196;
const PAD_L = 58;
const PAD_R = 40;
const PAD_T = 14;
const PAD_B = 22;

function toPath(coords: readonly (readonly [number, number])[]): string {
  return coords
    .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(" ");
}

/** Pure deterministic SVG path layout for 30d Global Market Cap (left axis) + Fear & Greed (0..100 right axis). */
export function buildDualSeriesGeometry(
  mcapPoints: readonly GlobalCapPointWire[],
  fgPoints: readonly FearGreedPointWire[],
): DualSeriesGeometry {
  const plotLeft = PAD_L;
  const plotRight = VIEW_W - PAD_R;
  const plotTop = PAD_T;
  const plotBottom = VIEW_H - PAD_B;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const allTs = [...mcapPoints.map((p) => p.ts), ...fgPoints.map((p) => p.ts)];
  const minTs = allTs.length > 0 ? Math.min(...allTs) : 0;
  const maxTs = allTs.length > 0 ? Math.max(...allTs) : 1;
  const tsSpan = maxTs > minTs ? maxTs - minTs : 1;
  const xOf = (ts: number) => plotLeft + ((ts - minTs) / tsSpan) * plotW;

  let mcapLinePath: string | null = null;
  let mcapAreaPath: string | null = null;
  let mcapMin: number | null = null;
  let mcapMax: number | null = null;
  let mcapLatestDot: { readonly x: number; readonly y: number } | null = null;

  if (mcapPoints.length >= 2) {
    const vals = mcapPoints.map((p) => p.value);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = hi > lo ? (hi - lo) * 0.1 : Math.max(lo * 0.05, 1);
    const loBound = Math.max(0, lo - pad);
    const hiBound = hi + pad;
    mcapMin = loBound;
    mcapMax = hiBound;
    const span = hiBound > loBound ? hiBound - loBound : 1;
    const coords = mcapPoints.map((p): readonly [number, number] => [
      xOf(p.ts),
      plotBottom - ((p.value - loBound) / span) * plotH,
    ]);
    mcapLinePath = toPath(coords);
    const first = coords[0];
    const last = coords.at(-1);
    if (first !== undefined && last !== undefined) {
      mcapAreaPath = `${mcapLinePath} L${last[0].toFixed(1)},${plotBottom.toFixed(1)} L${first[0].toFixed(1)},${plotBottom.toFixed(1)} Z`;
      mcapLatestDot = { x: last[0], y: last[1] };
    }
  }

  let fgLinePath: string | null = null;
  let fgLatestDot: { readonly x: number; readonly y: number } | null = null;
  if (fgPoints.length >= 2) {
    const coords = fgPoints.map((p): readonly [number, number] => {
      const clamped = Math.max(0, Math.min(100, p.value));
      return [xOf(p.ts), plotBottom - (clamped / 100) * plotH];
    });
    fgLinePath = toPath(coords);
    const last = coords.at(-1);
    if (last !== undefined) fgLatestDot = { x: last[0], y: last[1] };
  }

  return {
    viewWidth: VIEW_W,
    viewHeight: VIEW_H,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    mcapLinePath,
    mcapAreaPath,
    fgLinePath,
    mcapMin,
    mcapMax,
    fgLatestDot,
    mcapLatestDot,
  };
}
