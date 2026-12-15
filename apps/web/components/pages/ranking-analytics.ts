/**
 * Pure analytics builders for `/ranking` Market Pulse interactive charts:
 * Momentum vs. Volume scatter, Volume Share breakdown, and 24h Order Flow.
 */
import {
  type EnrichedToken,
  formatCompact,
  TOKEN_CATEGORIES,
  type TokenCategory,
} from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import type { ExploreCategoryFilter } from "./explore-page-logic";

export type PulseTone = "up" | "down" | "flat";

export interface ScatterPoint {
  readonly mint: string;
  readonly symbol: string;
  readonly name: string;
  readonly href: string;
  readonly priceUsd: number | null;
  readonly change24hPct: number;
  readonly volume24hUsd: number;
  readonly marketCapUsd: number | null;
  readonly buySharePct: number | null;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly tone: PulseTone;
  readonly labeled: boolean;
}

export interface MomentumScatter {
  readonly points: readonly ScatterPoint[];
  readonly xTicks: readonly { readonly label: string; readonly x: number }[];
  readonly yCap: number;
  readonly medianX: number;
  readonly totalEligible: number;
}

export interface VolumeShareRow {
  readonly id: string;
  readonly label: string;
  readonly href: string | null;
  readonly categoryId: TokenCategory | null;
  readonly volume24hUsd: number;
  readonly sharePct: number;
  readonly change24hPct: number | null;
  readonly tone: PulseTone;
}

export interface VolumeShareSummary {
  readonly mode: "categories" | "tokens";
  readonly totalVolumeUsd: number;
  readonly rows: readonly VolumeShareRow[];
}

export interface OrderFlowRow {
  readonly mint: string;
  readonly symbol: string;
  readonly href: string;
  readonly buySharePct: number;
  readonly tone: PulseTone;
}

export interface OrderFlowSummary {
  readonly rows: readonly OrderFlowRow[];
  readonly buyLeaning: number;
  readonly sellLeaning: number;
}

const isFin = (v: number | null): v is number => v !== null && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const tokenHref = (t: EnrichedToken): string =>
  t.verified === false ? tokenPath(t.mint) : tokenPath(t.symbol);

function toneOf(change: number | null): PulseTone {
  if (!isFin(change)) return "flat";
  return change > 0.05 ? "up" : change < -0.05 ? "down" : "flat";
}

function chooseYCap(changes: readonly number[]): number {
  const maxAbs = changes.reduce((m, c) => Math.max(m, Math.abs(c)), 0);
  for (const cap of [1, 5, 10, 15, 25, 40]) {
    if (maxAbs <= cap) return cap;
  }
  return 60;
}

/** Builds a log-volume vs. 24h-move scatter plot for up to 36 highest-volume tokens. */
export function buildMomentumScatter(
  tokens: readonly EnrichedToken[],
  category: ExploreCategoryFilter,
  limit = 36,
): MomentumScatter {
  const nonStables = category === "all" ? tokens.filter((t) => t.category !== "stable") : tokens;
  const scoped = nonStables.length > 0 ? nonStables : tokens;
  const eligible = scoped.filter(
    (t): t is EnrichedToken & { volume24hUsd: number; change24hPct: number } =>
      isFin(t.volume24hUsd) && t.volume24hUsd > 0 && isFin(t.change24hPct),
  );
  if (eligible.length === 0) {
    return { points: [], xTicks: [], yCap: 10, medianX: 0.5, totalEligible: 0 };
  }

  const picked = [...eligible]
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd || a.symbol.localeCompare(b.symbol))
    .slice(0, limit);
  const volLogs = picked.map((t) => Math.log10(t.volume24hUsd));
  const minLog = Math.floor(Math.min(...volLogs));
  const maxLog = Math.max(minLog + 1, Math.ceil(Math.max(...volLogs)));
  const logSpan = maxLog - minLog;
  const sortedLogs = [...volLogs].sort((a, b) => a - b);
  const medianX = clamp(
    ((sortedLogs[Math.floor(sortedLogs.length / 2)] ?? minLog) - minLog) / logSpan,
    0.08,
    0.92,
  );
  const yCap = chooseYCap(picked.map((t) => t.change24hPct));

  const mcapLogs = picked
    .map((t) => (isFin(t.marketCapUsd) && t.marketCapUsd > 0 ? Math.log10(t.marketCapUsd) : null))
    .filter((v): v is number => v !== null);
  const minMcap = mcapLogs.length > 0 ? Math.min(...mcapLogs) : 6;
  const maxMcap = mcapLogs.length > 0 ? Math.max(minMcap + 1, Math.max(...mcapLogs)) : 11;

  const labelMints = new Set<string>(picked.slice(0, 3).map((t) => t.mint));
  const topUp = [...picked].sort((a, b) => b.change24hPct - a.change24hPct)[0];
  const topDown = [...picked].sort((a, b) => a.change24hPct - b.change24hPct)[0];
  if (topUp) labelMints.add(topUp.mint);
  if (topDown) labelMints.add(topDown.mint);

  const points: ScatterPoint[] = picked.map((t, idx) => {
    const x = clamp(((volLogs[idx] ?? minLog) - minLog) / logSpan, 0.02, 0.98);
    const y = clamp(0.5 - (clamp(t.change24hPct, -yCap, yCap) / yCap) * 0.46, 0.04, 0.96);
    const mLog = isFin(t.marketCapUsd) && t.marketCapUsd > 0 ? Math.log10(t.marketCapUsd) : null;
    const r =
      mLog === null
        ? 5.5
        : Math.round((4.8 + clamp((mLog - minMcap) / (maxMcap - minMcap), 0, 1) * 5.2) * 10) / 10;
    return {
      mint: t.mint,
      symbol: t.symbol,
      name: t.name,
      href: tokenHref(t),
      priceUsd: t.priceUsd,
      change24hPct: t.change24hPct,
      volume24hUsd: t.volume24hUsd,
      marketCapUsd: t.marketCapUsd,
      buySharePct: t.buySharePct,
      x,
      y,
      r,
      tone: toneOf(t.change24hPct),
      labeled: labelMints.has(t.mint),
    };
  });

  const step = logSpan > 5 ? 2 : 1;
  const xTicks: { label: string; x: number }[] = [];
  for (let exp = minLog; exp <= maxLog; exp += step) {
    xTicks.push({ label: formatCompact(10 ** exp), x: (exp - minLog) / logSpan });
  }
  return { points, xTicks, yCap, medianX, totalEligible: eligible.length };
}

/** Builds 24h volume share by category (on `all`) or by top tokens (on a specific category). */
export function buildVolumeShare(
  tokens: readonly EnrichedToken[],
  category: ExploreCategoryFilter,
): VolumeShareSummary {
  const withVol = tokens.filter(
    (t): t is EnrichedToken & { volume24hUsd: number } =>
      isFin(t.volume24hUsd) && t.volume24hUsd > 0,
  );
  const totalVolumeUsd = withVol.reduce((sum, t) => sum + t.volume24hUsd, 0);

  if (category === "all") {
    const byCat = new Map<TokenCategory, { vol: number; wSum: number; wVol: number }>();
    for (const t of withVol) {
      const cur = byCat.get(t.category) ?? { vol: 0, wSum: 0, wVol: 0 };
      cur.vol += t.volume24hUsd;
      if (isFin(t.change24hPct)) {
        cur.wSum += t.change24hPct * t.volume24hUsd;
        cur.wVol += t.volume24hUsd;
      }
      byCat.set(t.category, cur);
    }
    const rows: VolumeShareRow[] = TOKEN_CATEGORIES.flatMap((cat) => {
      const s = byCat.get(cat.id);
      if (!s || s.vol <= 0) return [];
      const weighted = s.wVol > 0 ? s.wSum / s.wVol : null;
      return [
        {
          id: cat.id,
          label: cat.label,
          href: null,
          categoryId: cat.id,
          volume24hUsd: s.vol,
          sharePct: totalVolumeUsd > 0 ? (s.vol / totalVolumeUsd) * 100 : 0,
          change24hPct: weighted,
          tone: toneOf(weighted),
        },
      ];
    }).sort((a, b) => b.volume24hUsd - a.volume24hUsd);
    return { mode: "categories", totalVolumeUsd, rows };
  }

  const sorted = [...withVol].sort(
    (a, b) => b.volume24hUsd - a.volume24hUsd || a.symbol.localeCompare(b.symbol),
  );
  const rows: VolumeShareRow[] = sorted.slice(0, 7).map((t) => ({
    id: t.mint,
    label: t.symbol,
    href: tokenHref(t),
    categoryId: null,
    volume24hUsd: t.volume24hUsd,
    sharePct: totalVolumeUsd > 0 ? (t.volume24hUsd / totalVolumeUsd) * 100 : 0,
    change24hPct: t.change24hPct,
    tone: toneOf(t.change24hPct),
  }));
  const rest = sorted.slice(7);
  if (rest.length > 0) {
    const restVol = rest.reduce((sum, t) => sum + t.volume24hUsd, 0);
    rows.push({
      id: "other",
      label: `Other (${rest.length})`,
      href: null,
      categoryId: null,
      volume24hUsd: restVol,
      sharePct: totalVolumeUsd > 0 ? (restVol / totalVolumeUsd) * 100 : 0,
      change24hPct: null,
      tone: "flat",
    });
  }
  return { mode: "tokens", totalVolumeUsd, rows };
}

/** Builds diverging 24h buy-vs-sell order flow rows from tokens with observed `buySharePct`. */
export function buildOrderFlowSummary(
  tokens: readonly EnrichedToken[],
  limit = 8,
): OrderFlowSummary {
  const observed = tokens.filter((t): t is EnrichedToken & { buySharePct: number } =>
    isFin(t.buySharePct),
  );
  let buyLeaning = 0;
  let sellLeaning = 0;
  for (const t of observed) {
    if (t.buySharePct > 51) buyLeaning += 1;
    else if (t.buySharePct < 49) sellLeaning += 1;
  }
  const rows: OrderFlowRow[] = [...observed]
    .sort(
      (a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) || a.symbol.localeCompare(b.symbol),
    )
    .slice(0, limit)
    .sort((a, b) => b.buySharePct - a.buySharePct)
    .map((t) => ({
      mint: t.mint,
      symbol: t.symbol,
      href: tokenHref(t),
      buySharePct: clamp(t.buySharePct, 0, 100),
      tone: t.buySharePct > 51 ? "up" : t.buySharePct < 49 ? "down" : "flat",
    }));
  return { rows, buyLeaning, sellLeaning };
}
