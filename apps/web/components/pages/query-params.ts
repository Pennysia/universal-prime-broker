import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export const DEFAULT_COMPARE_SYMBOLS = ["SOL", "JUP", "RAY", "mSOL"] as const;
export const COMPARE_MAX = 4;

export type PortfolioTab = "holdings" | "positions" | "watchlist";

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
  return "holdings";
}
