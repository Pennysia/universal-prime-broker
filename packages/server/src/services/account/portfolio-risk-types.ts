/**
 * Types and pure risk/overhang/perp-hedge selectors for `GET /api/v1/account/risk?wallet=...`.
 * Fail-closed: tokens lacking supply breakdown return `null` (never assume 100% circulating).
 */
import type { CoinSupplyBreakdownData } from "@upb/coingecko/endpoints/supply-breakdown";
import type { AuthorityFlag, HoneypotFlag } from "@upb/coingecko/endpoints/token-info";
import type { Mint, UnixMs, Wallet } from "@upb/core/model/amount";

export const PORTFOLIO_RISK_ROUTE_PATH = "/api/v1/account/risk";
export const MAX_AUDITED_HOLDINGS = 10;

export interface PerpHedgeMarketQuote {
  readonly venue: string;
  readonly symbol: string;
  readonly fundingRateHourlyBps: number | null;
  readonly maxLeverage?: number | null;
}

export interface PortfolioHedgeVenue {
  readonly venue: string;
  readonly symbol: string;
  readonly fundingRateHourlyBps: number | null;
  /** Directional hourly cost for a short hedge in bps (negative = short earns funding). */
  readonly shortCostHourlyBps: number | null;
  readonly maxLeverage: number | null;
  readonly href: string;
}

export interface PortfolioTopOverhangWallet {
  readonly address: string;
  readonly label: string;
  readonly blockchain: string | null;
  readonly pctOfTotal: number | null;
}

export interface PortfolioRugCheckSummary {
  readonly score: number | null;
  readonly scoreNormalised: number | null;
  readonly lpLockedPct: number | null;
  readonly dangerCount: number;
  readonly warnCount: number;
  readonly topRisk: string | null;
}

export type RiskSeverity = "low" | "medium" | "high" | "unknown";

export interface PortfolioHoldingRisk {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly valueUsd: number | null;
  /** Non-circulating share of total supply (0..100), or null when supply_breakdown is absent. */
  readonly nonCirculatingOverhangPct: number | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly topNonCirculatingWallet: PortfolioTopOverhangWallet | null;
  readonly supplyReason: string | null;
  readonly mintAuthority: AuthorityFlag;
  readonly freezeAuthority: AuthorityFlag;
  readonly regulatedIssuer?: boolean;
  readonly isHoneypot: HoneypotFlag;
  readonly gtScore: number | null;
  readonly top10HolderPct: number | null;
  readonly tokenInfoReason: string | null;
  readonly rugCheck: PortfolioRugCheckSummary | null;
  readonly perpHedge: PortfolioHedgeVenue | null;
  readonly flags: readonly string[];
  readonly severity: RiskSeverity;
}

export interface PortfolioRiskSummary {
  readonly auditedCount: number;
  readonly totalHoldings: number;
  readonly highOverhangCount: number;
  readonly authorityRiskCount: number;
  readonly rugDangerCount: number;
  readonly hedgeableCount: number;
}

export interface PortfolioRiskResponse {
  readonly wallet: Wallet;
  readonly observedAt: UnixMs;
  readonly summary: PortfolioRiskSummary;
  readonly holdings: readonly PortfolioHoldingRisk[];
}

const MULTIPLIER_SYMBOLS = new Set(["BONK", "PEPE", "FLOKI", "SHIB", "WEN", "BOME", "MEW", "CAT"]);

/** Canonicalizes perp market symbols (e.g., `SOL-PERP`, `1000BONK`, `kBONK`) to base ticker. */
export function canonicalPerpBaseSymbol(rawSymbol: string): string {
  const upper = rawSymbol
    .trim()
    .toUpperCase()
    .replace(/[-_/]?(PERP|USD|USDC|USDT)$/i, "")
    .replace(/[-_/]PERP$/i, "");
  const thousandMatch = /^(?:1000|10000|1M|K)([A-Z0-9]+)$/.exec(upper);
  if (thousandMatch?.[1] !== undefined && MULTIPLIER_SYMBOLS.has(thousandMatch[1])) {
    return thousandMatch[1];
  }
  return upper;
}

/** Directional hourly funding cost in bps for opening a SHORT hedge (negative = short earns). */
export function shortFundingCostHourlyBps(quote: PerpHedgeMarketQuote): number | null {
  if (quote.fundingRateHourlyBps === null || !Number.isFinite(quote.fundingRateHourlyBps)) {
    return null;
  }
  const cost =
    quote.venue === "jupiter_perps" ? quote.fundingRateHourlyBps : -quote.fundingRateHourlyBps;
  return Object.is(cost, -0) ? 0 : Math.round(cost * 10_000) / 10_000;
}

/** Picks the cheapest short perp hedge venue for a holding symbol, or null when unmatched. */
export function selectCheapestShortHedge(
  holdingSymbol: string,
  markets: readonly PerpHedgeMarketQuote[],
): PortfolioHedgeVenue | null {
  const target = canonicalPerpBaseSymbol(holdingSymbol);
  if (target.length === 0) return null;
  const matching = markets.filter((m) => canonicalPerpBaseSymbol(m.symbol) === target);
  if (matching.length === 0) return null;

  let best: { readonly q: PerpHedgeMarketQuote; readonly cost: number | null } | null = null;
  for (const q of matching) {
    const cost = shortFundingCostHourlyBps(q);
    if (best === null) {
      best = { q, cost };
      continue;
    }
    if (cost !== null && (best.cost === null || cost < best.cost)) {
      best = { q, cost };
    }
  }
  if (best === null) return null;
  return {
    venue: best.q.venue,
    symbol: best.q.symbol,
    fundingRateHourlyBps: best.q.fundingRateHourlyBps,
    shortCostHourlyBps: best.cost,
    maxLeverage:
      best.q.maxLeverage !== undefined && best.q.maxLeverage !== null && best.q.maxLeverage > 0
        ? best.q.maxLeverage
        : null,
    href: `/t/${encodeURIComponent(holdingSymbol)}?mode=perp&side=short`,
  };
}

/** Computes fail-closed non-circulating overhang % (0..100) and top labeled wallet. */
export function extractSupplyOverhang(breakdown: CoinSupplyBreakdownData | null): {
  readonly nonCirculatingOverhangPct: number | null;
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly topNonCirculatingWallet: PortfolioTopOverhangWallet | null;
} {
  if (breakdown === null) {
    return {
      nonCirculatingOverhangPct: null,
      circulatingSupply: null,
      totalSupply: null,
      topNonCirculatingWallet: null,
    };
  }
  const { totalSupply, circulatingSupply, nonCirculatingSupply, wallets } = breakdown;
  let overhangPct: number | null = null;
  if (totalSupply !== null && totalSupply > 0) {
    if (nonCirculatingSupply !== null) {
      overhangPct = Math.min(100, Math.max(0, (nonCirculatingSupply / totalSupply) * 100));
    } else if (circulatingSupply !== null && circulatingSupply <= totalSupply) {
      overhangPct = Math.min(
        100,
        Math.max(0, ((totalSupply - circulatingSupply) / totalSupply) * 100),
      );
    }
  }
  const sortedWallets = [...wallets].sort((a, b) => (b.pctOfTotal ?? -1) - (a.pctOfTotal ?? -1));
  const top = sortedWallets[0] ?? null;
  return {
    nonCirculatingOverhangPct: overhangPct !== null ? Math.round(overhangPct * 100) / 100 : null,
    circulatingSupply,
    totalSupply,
    topNonCirculatingWallet:
      top !== null
        ? {
            address: top.address,
            label: top.label,
            blockchain: top.blockchain,
            pctOfTotal: top.pctOfTotal !== null ? Math.round(top.pctOfTotal * 100) / 100 : null,
          }
        : null,
  };
}

/** Derives concise human-readable risk flags and overall severity for one audited holding. */
export function evaluateHoldingFlags(input: {
  readonly nonCirculatingOverhangPct: number | null;
  readonly mintAuthority: AuthorityFlag;
  readonly freezeAuthority: AuthorityFlag;
  readonly isRegulatedIssuer?: boolean;
  readonly isHoneypot: HoneypotFlag;
  readonly gtScore: number | null;
  readonly rugCheck: PortfolioRugCheckSummary | null;
}): { readonly flags: readonly string[]; readonly severity: RiskSeverity } {
  const flags: string[] = [];
  let high = false;
  let medium = false;
  const regulated = input.isRegulatedIssuer === true;
  const hasAnySignal =
    input.nonCirculatingOverhangPct !== null ||
    input.mintAuthority !== null ||
    input.freezeAuthority !== null ||
    input.isHoneypot !== null ||
    input.gtScore !== null ||
    input.rugCheck !== null;

  if (input.isHoneypot === "yes") {
    flags.push("Honeypot flagged");
    high = true;
  }
  if (!regulated && input.mintAuthority === "yes") {
    flags.push("Mint authority active");
    high = true;
  }
  if (!regulated && input.freezeAuthority === "yes") {
    flags.push("Freeze authority active");
    high = true;
  }
  if (input.rugCheck !== null && input.rugCheck.dangerCount > 0) {
    flags.push(
      input.rugCheck.topRisk !== null
        ? `RugCheck: ${input.rugCheck.topRisk}`
        : `RugCheck: ${input.rugCheck.dangerCount} danger`,
    );
    high = true;
  } else if (input.rugCheck !== null && input.rugCheck.warnCount > 0) {
    flags.push(`RugCheck: ${input.rugCheck.warnCount} warn`);
    medium = true;
  }
  if (input.nonCirculatingOverhangPct !== null) {
    if (input.nonCirculatingOverhangPct >= 40) {
      flags.push(`${Math.round(input.nonCirculatingOverhangPct)}% supply overhang`);
      high = true;
    } else if (input.nonCirculatingOverhangPct >= 20) {
      flags.push(`${Math.round(input.nonCirculatingOverhangPct)}% supply overhang`);
      medium = true;
    }
  }
  if (input.gtScore !== null && input.gtScore < 50) {
    flags.push(`Low GT Score (${Math.round(input.gtScore)})`);
    medium = true;
  }

  const severity: RiskSeverity = !hasAnySignal
    ? "unknown"
    : high
      ? "high"
      : medium
        ? "medium"
        : "low";
  return { flags, severity };
}
