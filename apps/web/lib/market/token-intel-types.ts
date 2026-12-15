import type { AssetProfile } from "@upb/core/screener-score";

export type IntelSeverity = "danger" | "warn" | "info" | "ok";
export type IntelRiskLevel = "low" | "moderate" | "elevated" | "high" | "unknown";

export interface GtScoreDetails {
  readonly pool: number | null;
  readonly transaction: number | null;
  readonly creation: number | null;
  readonly info: number | null;
  readonly holders: number | null;
}

export interface HolderDistribution {
  readonly top10Pct: number | null;
  readonly next10Pct: number | null;
  readonly next20Pct: number | null;
  readonly restPct: number | null;
}

export interface TokenOnchainInfo {
  readonly mint: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly decimals: number | null;
  readonly coingeckoCoinId: string | null;
  readonly gtScore: number | null;
  readonly gtScoreDetails: GtScoreDetails | null;
  readonly mintAuthority: "yes" | "no" | null;
  readonly freezeAuthority: "yes" | "no" | null;
  readonly isHoneypot: "yes" | "no" | "unknown" | null;
  readonly holdersCount: number | null;
  readonly holderDistribution: HolderDistribution | null;
  readonly imageUrl: string | null;
  readonly websites: readonly string[];
  readonly twitterHandle: string | null;
  readonly telegramHandle: string | null;
  readonly discordUrl: string | null;
  readonly description: string | null;
  readonly observedAt: number;
}

export interface TokenIntelAlert {
  readonly code: string;
  readonly severity: IntelSeverity;
  readonly title: string;
  readonly detail: string;
}

export interface TopTraderWire {
  readonly address: string;
  readonly label: string | null;
  readonly realizedPnlUsd: number | null;
  readonly unrealizedPnlUsd: number | null;
  readonly avgBuyPriceUsd: number | null;
  readonly avgSellPriceUsd: number | null;
  readonly totalBuyUsd: number | null;
  readonly totalSellUsd: number | null;
  readonly totalBuyCount: number | null;
  readonly totalSellCount: number | null;
  readonly explorerUrl: string | null;
}

export interface HoldersChartWire {
  readonly days: "7" | "30";
  readonly points: readonly { readonly ts: number; readonly count: number }[];
  readonly latestCount: number | null;
  readonly earliestCount: number | null;
  readonly changePct: number | null;
}

export interface TokenIntelPayload {
  readonly mint: string;
  readonly reviewedSymbol?: string | null;
  readonly assetProfile?: AssetProfile;
  readonly info: TokenOnchainInfo | null;
  readonly holderDistribution?: HolderDistribution | null;
  readonly top10Pct: number | null;
  readonly top20Pct: number | null;
  readonly topPoolReserveUsd: number | null;
  readonly poolCount: number;
  readonly alerts: readonly TokenIntelAlert[];
  readonly riskLevel: IntelRiskLevel;
  readonly topTraders?: readonly TopTraderWire[] | null;
  readonly topTradersReason?: string | null;
  readonly smartMoneyAvgEntryUsd?: number | null;
  readonly holdersChart?: HoldersChartWire | null;
  readonly holdersChartReason?: string | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
}
