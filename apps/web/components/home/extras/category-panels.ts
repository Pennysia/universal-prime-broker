import type { EnrichedToken, TokenCategory } from "../../../lib/market/catalog";

export const BIG_LAYOUTS = ["band", "white", "dark", "grey"] as const;
export type BigLayout = (typeof BIG_LAYOUTS)[number];

export type TypeColumn<T> = { readonly big: T } | { readonly pair: readonly [T, T] };

export type PaletteId = "token" | "stable" | "meme" | "lst" | "defi" | "hot" | "trending" | "infra";

interface CategoryPanelDef {
  readonly id: PaletteId;
  readonly label: string;
  readonly href: string;
  readonly isStable?: boolean;
  readonly select: (tokens: readonly EnrichedToken[]) => readonly EnrichedToken[];
}

export interface MoverSummary {
  readonly symbol: string;
  readonly change: number;
}

export type CategoryStandouts =
  | { readonly kind: "movers"; readonly best: MoverSummary; readonly worst: MoverSummary }
  | { readonly kind: "peg"; readonly furthest: MoverSummary }
  | null;

export interface CategoryPanelRow {
  readonly id: PaletteId;
  readonly label: string;
  readonly href: string;
  readonly members: readonly EnrichedToken[];
  readonly leaders: readonly EnrichedToken[];
  readonly change24h: number | null;
  readonly marketCap: number | null;
  readonly volume24h: number | null;
  readonly spark24h: readonly number[] | null;
  readonly up: number;
  readonly down: number;
  readonly standouts: CategoryStandouts;
}

const byCategory = (cat: TokenCategory) => (tokens: readonly EnrichedToken[]) =>
  tokens.filter((t) => t.category === cat);

const bySymbols = (symbols: readonly string[]) => {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  return (tokens: readonly EnrichedToken[]) =>
    tokens.filter((t) => wanted.has(t.symbol.toUpperCase()));
};

const PANEL_DEFS: readonly CategoryPanelDef[] = [
  { id: "token", label: "Tokens", href: "/category/tokens", select: byCategory("token") },
  {
    id: "stable",
    label: "Stablecoins",
    href: "/category/stablecoins",
    isStable: true,
    select: byCategory("stable"),
  },
  {
    id: "trending",
    label: "Trending",
    href: "/category/trending",
    select: (tokens) => tokens,
  },
  { id: "meme", label: "Memes", href: "/category/memes", select: byCategory("meme") },
  {
    id: "lst",
    label: "Liquid Staking",
    href: "/category/liquid-staking",
    select: byCategory("lst"),
  },
  {
    id: "defi",
    label: "DeFi",
    href: "/category/tokens",
    select: bySymbols(["JUP", "RAY", "JTO", "PYTH"]),
  },
  {
    id: "hot",
    label: "Hot Movers",
    href: "/category/hot",
    select: (tokens) => tokens.filter((t) => t.category !== "stable"),
  },
  {
    id: "infra",
    label: "Core Solana",
    href: "/category/tokens",
    select: bySymbols(["SOL", "JTO", "PYTH"]),
  },
];

const isFiniteNum = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** Alternates full-height market cards with stacked pairs of half-height tiles. */
export function planColumns<T>(rows: readonly T[]): TypeColumn<T>[] {
  const bigs = rows.slice(0, Math.ceil(rows.length / 3));
  const rest = rows.slice(bigs.length);
  const cols: TypeColumn<T>[] = [];
  let big = true;
  while (bigs.length > 0 || rest.length > 0) {
    const [a, b] = rest;
    if (big && bigs.length > 0) cols.push({ big: bigs.shift() as T });
    else if (a !== undefined && b !== undefined) {
      cols.push({ pair: [a, b] });
      rest.splice(0, 2);
    } else if (a !== undefined) {
      cols.push({ big: a });
      rest.splice(0, 1);
    } else cols.push({ big: bigs.shift() as T });
    big = !big;
  }
  return cols;
}

function sumFinite(values: readonly (number | null)[]): number | null {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (!isFiniteNum(v)) continue;
    sum += v;
    count += 1;
  }
  return count > 0 ? sum : null;
}

function weightedChange(members: readonly EnrichedToken[]): number | null {
  let wSum = 0;
  let wTotal = 0;
  let eqSum = 0;
  let eqCount = 0;
  for (const t of members) {
    if (!isFiniteNum(t.change24hPct)) continue;
    eqSum += t.change24hPct;
    eqCount += 1;
    if (isFiniteNum(t.marketCapUsd) && t.marketCapUsd > 0) {
      wSum += t.change24hPct * t.marketCapUsd;
      wTotal += t.marketCapUsd;
    }
  }
  if (wTotal > 0) return wSum / wTotal;
  return eqCount > 0 ? eqSum / eqCount : null;
}

function weightedSpark(members: readonly EnrichedToken[]): readonly number[] | null {
  const withSpark = members.filter(
    (t): t is EnrichedToken & { sparkline24h: readonly number[] } => {
      const s = t.sparkline24h;
      return s !== null && s.length >= 2 && isFiniteNum(s[0]) && s[0] > 0;
    },
  );
  if (withSpark.length === 0) return null;
  const weighted = withSpark.filter((t) => isFiniteNum(t.marketCapUsd) && t.marketCapUsd > 0);
  const active = weighted.length > 0 ? weighted : withSpark;
  const len = Math.min(...active.map((t) => t.sparkline24h.length));
  const weights = active.map((t) =>
    weighted.length > 0 && isFiniteNum(t.marketCapUsd) ? t.marketCapUsd : 1,
  );
  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  return Array.from({ length: len }, (_, i) => {
    let acc = 0;
    for (let m = 0; m < active.length; m++) {
      const s = active[m]?.sparkline24h;
      if (!s) continue;
      const offset = s.length - len;
      const start = s[offset] ?? 1;
      acc += (weights[m] ?? 0) * (((s[offset + i] ?? start) / start) * 100);
    }
    return acc / weightSum;
  });
}

function computeStandouts(members: readonly EnrichedToken[], isStable: boolean): CategoryStandouts {
  if (isStable) {
    let furthest: MoverSummary | null = null;
    for (const t of members) {
      if (!isFiniteNum(t.priceUsd)) continue;
      const off = (t.priceUsd - 1) * 100;
      if (!furthest || Math.abs(off) > Math.abs(furthest.change)) {
        furthest = { symbol: t.symbol, change: off };
      }
    }
    return furthest ? { kind: "peg", furthest } : null;
  }
  const priced = members.filter((t): t is EnrichedToken & { readonly change24hPct: number } =>
    isFiniteNum(t.change24hPct),
  );
  if (priced.length < 2) return null;
  const sorted = [...priced].sort((a, b) => b.change24hPct - a.change24hPct);
  const best = sorted[0];
  const worst = sorted.at(-1);
  if (!best || !worst) return null;
  return {
    kind: "movers",
    best: { symbol: best.symbol, change: best.change24hPct },
    worst: { symbol: worst.symbol, change: worst.change24hPct },
  };
}

/** Builds live market-panel rows for the "Shop by category." horizontal rail. */
export function buildCategoryRows(tokens: readonly EnrichedToken[]): CategoryPanelRow[] {
  return PANEL_DEFS.map((def) => {
    const members = def.select(tokens);
    const leaders = [...members]
      .sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1))
      .slice(0, 3);
    let up = 0;
    let down = 0;
    for (const t of members) {
      if (!isFiniteNum(t.change24hPct) || t.change24hPct === 0) continue;
      if (t.change24hPct > 0) up += 1;
      else down += 1;
    }
    return {
      id: def.id,
      label: def.label,
      href: def.href,
      members,
      leaders,
      change24h: weightedChange(members),
      marketCap: sumFinite(members.map((m) => m.marketCapUsd)),
      volume24h: sumFinite(members.map((m) => m.volume24hUsd)),
      spark24h: weightedSpark(members),
      up,
      down,
      standouts: computeStandouts(members, def.isStable === true),
    };
  }).filter((r) => r.members.length > 0);
}
