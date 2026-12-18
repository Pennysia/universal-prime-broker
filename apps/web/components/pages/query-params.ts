import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export const DEFAULT_COMPARE_SYMBOLS = ["SOL", "JUP", "RAY", "mSOL"] as const;
export const COMPARE_MAX = 4;

export type PortfolioTab =
  | "holdings"
  | "positions"
  | "analytics"
  | "intel"
  | "orders"
  | "watchlist";

/** Resolves a `?tokens=SOL,JUP` query param to 1..4 canonical reviewed token symbols. */
export function parseCompareSymbols(raw: string | string[] | undefined): string[] {
  const joined = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const parts = joined
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");

  const picked: string[] = [];
  for (const part of parts) {
    const match = REVIEWED_TOKENS.find((t) => t.symbol.toLowerCase() === part);
    if (match && !picked.includes(match.symbol)) {
      picked.push(match.symbol);
      if (picked.length >= COMPARE_MAX) break;
    }
  }
  return picked.length > 0 ? picked : [...DEFAULT_COMPARE_SYMBOLS];
}

export function parsePortfolioTab(raw: string | undefined): PortfolioTab {
  if (raw === "watchlist") return "watchlist";
  if (raw === "positions") return "positions";
  if (raw === "analytics") return "analytics";
  if (raw === "intel") return "intel";
  if (raw === "orders") return "orders";
  return "holdings";
}

export interface PortfolioTabItem {
  readonly id: PortfolioTab;
  readonly label: string;
  readonly count: number | null;
}

export function buildPortfolioTabs(
  connected: boolean,
  counts: {
    readonly holdings: number | null;
    readonly positions: number | null;
    readonly watchlist: number;
  },
): readonly PortfolioTabItem[] {
  if (!connected) {
    return [
      { id: "holdings", label: "Holdings", count: null },
      { id: "positions", label: "Perp positions", count: null },
      { id: "watchlist", label: "Watchlist", count: counts.watchlist },
    ];
  }
  return [
    { id: "holdings", label: "Holdings", count: counts.holdings },
    { id: "positions", label: "Perp positions", count: counts.positions },
    { id: "analytics", label: "Analytics", count: null },
    { id: "intel", label: "Bag intel", count: null },
    { id: "orders", label: "Orders", count: null },
    { id: "watchlist", label: "Watchlist", count: counts.watchlist },
  ];
}

/** Updates `?tab=` in the browser URL without triggering a navigation reload. */
export function syncPortfolioTabUrl(next: PortfolioTab): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (next === "holdings") url.searchParams.delete("tab");
  else url.searchParams.set("tab", next);
  window.history.replaceState(null, "", url);
}
