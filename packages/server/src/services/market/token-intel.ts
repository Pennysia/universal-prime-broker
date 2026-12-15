/**
 * Pure pre-trade risk intelligence evaluation for `/api/v1/tokens/:key/intel`.
 * Derives structured risk alerts strictly from observed CoinGecko onchain token info,
 * top-holder concentration, and DEX pool reserves; fails closed to "unknown" when empty.
 */
import type { SolanaHoldersChart } from "@upb/coingecko/endpoints/holders-chart";
import type {
  HolderDistribution,
  SolanaOnchainTokenInfo,
} from "@upb/coingecko/endpoints/token-info";
import type { SolanaTopTrader } from "@upb/coingecko/endpoints/top-traders";
import type { Mint, TokenInfo, UnixMs } from "@upb/core/model/amount";
import { type AssetProfile, classifyAssetProfile } from "@upb/core/screener-score";
import type { ParsedScreenerRouteQuery } from "./screener-logic";

export type IntelSeverity = "danger" | "warn" | "info" | "ok";
export type IntelRiskLevel = "low" | "moderate" | "elevated" | "high" | "unknown";

export interface TokenIntelAlert {
  readonly code: string;
  readonly severity: IntelSeverity;
  readonly title: string;
  readonly detail: string;
}

export interface TokenIntelRouteResponse {
  readonly mint: Mint;
  readonly reviewedSymbol: string | null;
  readonly assetProfile: AssetProfile;
  readonly info: SolanaOnchainTokenInfo | null;
  readonly holderDistribution?: HolderDistribution | null;
  readonly top10Pct: number | null;
  readonly top20Pct: number | null;
  readonly topPoolReserveUsd: number | null;
  readonly poolCount: number;
  readonly alerts: readonly TokenIntelAlert[];
  readonly riskLevel: IntelRiskLevel;
  readonly topTraders?: readonly SolanaTopTrader[] | null;
  readonly topTradersReason?: string | null;
  readonly smartMoneyAvgEntryUsd?: number | null;
  readonly holdersChart?: SolanaHoldersChart | null;
  readonly holdersChartReason?: string | null;
  readonly observedAt: UnixMs | null;
  readonly reason: string | null;
}

export function emptyIntel(
  mint: Mint,
  reviewed: TokenInfo | null,
  reason: string,
): TokenIntelRouteResponse {
  return {
    mint,
    reviewedSymbol: reviewed?.symbol ?? null,
    assetProfile: classifyAssetProfile(reviewed),
    info: null,
    holderDistribution: null,
    top10Pct: null,
    top20Pct: null,
    topPoolReserveUsd: null,
    poolCount: 0,
    alerts: [],
    riskLevel: "unknown",
    topTraders: null,
    topTradersReason: reason,
    smartMoneyAvgEntryUsd: null,
    holdersChart: null,
    holdersChartReason: reason,
    observedAt: null,
    reason,
  };
}

export function screenerCacheKey(parsed: ParsedScreenerRouteQuery): string {
  const q = parsed.query;
  return JSON.stringify({
    preset: parsed.preset,
    sort: q.sort ?? null,
    dexes: q.dexes ? [...q.dexes].sort() : null,
    quotes: q.quoteTokenAddresses ? [...q.quoteTokenAddresses].sort() : null,
    fdvUsdMin: q.fdvUsdMin ?? null,
    fdvUsdMax: q.fdvUsdMax ?? null,
    reserveUsdMin: q.reserveUsdMin ?? null,
    reserveUsdMax: q.reserveUsdMax ?? null,
    volume24hUsdMin: q.volume24hUsdMin ?? null,
    poolCreatedHourMax: q.poolCreatedHourMax ?? null,
    txCount24hMin: q.txCount24hMin ?? null,
    checks: q.checks ? [...q.checks].sort() : null,
    page: q.page ?? 1,
  });
}

export function maxPoolReserveUsd(pools: readonly { reserveUsd: string | null }[]): number | null {
  let best: number | null = null;
  for (const p of pools) {
    if (p.reserveUsd === null) continue;
    const n = Number(p.reserveUsd);
    if (Number.isFinite(n) && n >= 0 && (best === null || n > best)) best = n;
  }
  return best;
}

export function evaluateTokenIntel(input: {
  readonly info: SolanaOnchainTokenInfo | null;
  readonly top10Pct: number | null;
  readonly topPoolReserveUsd: number | null;
  readonly isReviewed?: boolean;
  readonly isRegulatedIssuer?: boolean;
}): { readonly alerts: readonly TokenIntelAlert[]; readonly riskLevel: IntelRiskLevel } {
  const {
    info,
    top10Pct,
    topPoolReserveUsd,
    isReviewed = false,
    isRegulatedIssuer = false,
  } = input;
  const alerts: TokenIntelAlert[] = [];
  // Reviewed blue-chips / tokenized assets include exchange custody, staking pools, and
  // protocol treasury vaults in CoinGecko's raw top-10 share — avoid rug-pull false alarms
  // unless the token also shows degraded on-chain health (honeypot, low GT, or thin reserve).
  const establishedReviewed =
    isReviewed &&
    info?.isHoneypot !== "yes" &&
    (info?.gtScore == null || info.gtScore >= 50) &&
    (topPoolReserveUsd === null || topPoolReserveUsd >= 25_000);

  if (info?.isHoneypot === "yes") {
    alerts.push({
      code: "honeypot_flagged",
      severity: "danger",
      title: "Honeypot risk flagged",
      detail: "CoinGecko onchain checks flagged this token as a potential honeypot.",
    });
  }
  if (info?.freezeAuthority === "yes") {
    if (establishedReviewed && isRegulatedIssuer) {
      alerts.push({
        code: "regulated_freeze_authority",
        severity: "info",
        title: "Regulated issuer freeze control",
        detail:
          "Compliance freeze authority is expected on regulated stablecoins and tokenized securities.",
      });
    } else {
      alerts.push({
        code: "freeze_authority_active",
        severity: "danger",
        title: "Freeze authority active",
        detail: "Token issuer retains freeze authority and can lock token accounts.",
      });
    }
  }
  if (info?.mintAuthority === "yes") {
    if (establishedReviewed && isRegulatedIssuer) {
      alerts.push({
        code: "regulated_mint_authority",
        severity: "info",
        title: "Regulated issuer mint authority",
        detail: "Regulated issuer mints and burns supply to match underlying reserves.",
      });
    } else {
      alerts.push({
        code: "mint_authority_active",
        severity: "warn",
        title: "Mint authority active",
        detail: "Token supply is not fixed; mint authority can issue additional tokens.",
      });
    }
  }
  if (info?.mintAuthority === "no" && info?.freezeAuthority === "no") {
    alerts.push({
      code: "authorities_revoked",
      severity: "ok",
      title: "Mint & freeze revoked",
      detail: "CoinGecko onchain data confirms mint and freeze authorities are disabled.",
    });
  }
  if (info?.gtScore !== null && info?.gtScore !== undefined) {
    if (info.gtScore >= 75) {
      alerts.push({
        code: "gt_score_strong",
        severity: "ok",
        title: `Strong GT Score (${info.gtScore.toFixed(0)}/100)`,
        detail: "Passes CoinGecko GeckoTerminal trust, liquidity, and activity benchmarks.",
      });
    } else if (info.gtScore >= 50) {
      alerts.push({
        code: "gt_score_moderate",
        severity: "info",
        title: `Moderate GT Score (${info.gtScore.toFixed(0)}/100)`,
        detail: "Review liquidity depth and holder concentration before sizing up.",
      });
    } else {
      alerts.push({
        code: "gt_score_low",
        severity: "warn",
        title: `Low GT Score (${info.gtScore.toFixed(0)}/100)`,
        detail: "Below CoinGecko 75-point quality threshold; trade with elevated caution.",
      });
    }
  }
  if (top10Pct !== null) {
    if (establishedReviewed && top10Pct >= 35) {
      alerts.push({
        code: "custodial_vault_concentration",
        severity: "info",
        title: `Top-10 share ${top10Pct.toFixed(1)}% (includes custody/vaults)`,
        detail:
          "CoinGecko's raw top-10 share for established reviewed tokens includes staking pools, exchange custody, and protocol treasury vaults — not solely single-whale risk.",
      });
    } else if (top10Pct >= 60) {
      alerts.push({
        code: "whale_concentration_high",
        severity: "danger",
        title: `High whale concentration (${top10Pct.toFixed(1)}%)`,
        detail: "Top 10 wallets hold over 60% of tracked supply — elevated dump risk.",
      });
    } else if (top10Pct >= 35) {
      alerts.push({
        code: "whale_concentration_mod",
        severity: "warn",
        title: `Moderate top-10 share (${top10Pct.toFixed(1)}%)`,
        detail: "Top 10 wallets control a meaningful share of token supply.",
      });
    } else {
      alerts.push({
        code: "whale_distribution_healthy",
        severity: "ok",
        title: `Broad holder distribution (${top10Pct.toFixed(1)}% top 10)`,
        detail: "Supply is distributed across wallets without extreme top-10 concentration.",
      });
    }
  }
  if (topPoolReserveUsd !== null) {
    if (topPoolReserveUsd < 25_000) {
      alerts.push({
        code: "thin_liquidity",
        severity: "danger",
        title: "Thin DEX liquidity",
        detail: "Deepest observed Solana pool holds under $25K reserve; expect high price impact.",
      });
    } else if (topPoolReserveUsd < 150_000) {
      alerts.push({
        code: "moderate_liquidity",
        severity: "warn",
        title: "Moderate DEX liquidity",
        detail: "Deepest observed pool is under $150K; size orders carefully.",
      });
    } else if (topPoolReserveUsd >= 1_000_000) {
      alerts.push({
        code: "deep_liquidity",
        severity: "ok",
        title: "Deep DEX liquidity",
        detail: "Over $1M in reserve on the deepest Solana pool supports low-impact routing.",
      });
    }
  }

  if (alerts.length === 0) return { alerts, riskLevel: "unknown" };
  const dangers = alerts.filter((a) => a.severity === "danger").length;
  const warns = alerts.filter((a) => a.severity === "warn").length;
  const riskLevel: IntelRiskLevel =
    dangers > 0 ? "high" : warns >= 2 ? "elevated" : warns === 1 ? "moderate" : "low";
  return { alerts, riskLevel };
}
