/**
 * Wire types for `GET /api/v1/tokens/:key/fundamentals`:
 * - Tokenomics (CoinGecko Analyst+ `/supply_breakdown` + `/coins/{id}` supply caps)
 * - Security (Immunefi official public bounties API + RugCheck SPL summary)
 * - Financials (DefiLlama keyless daily Fees & Revenue summary + historical chart)
 */
import type { NonCirculatingWallet } from "@upb/coingecko/endpoints/supply-breakdown";
import type { UnixMs } from "@upb/core/model/amount";

export type SupplySegmentTone = "circulating" | "locked" | "unissued";

export interface SupplyAllocationSegment {
  readonly id: SupplySegmentTone;
  readonly label: string;
  readonly amount: number;
  readonly pct: number;
}

export interface TokenomicsData {
  readonly circulatingSupply: number | null;
  readonly totalSupply: number | null;
  readonly maxSupply: number | null;
  readonly outstandingSupply: number | null;
  readonly nonCirculatingSupply: number | null;
  readonly lastUpdated: string | null;
  readonly segments: readonly SupplyAllocationSegment[];
  readonly wallets: readonly NonCirculatingWallet[];
  readonly source: "coingecko" | null;
}

export interface ImmunefiRewardTier {
  readonly severity: string;
  readonly assetType: string | null;
  readonly maxRewardUsd: number | null;
  readonly fixedRewardUsd: number | null;
}

export interface ImmunefiBountyData {
  readonly project: string;
  readonly slug: string;
  readonly url: string;
  readonly maxBountyUsd: number;
  readonly rewards: readonly ImmunefiRewardTier[];
  readonly ecosystem: readonly string[];
  readonly isPaused: boolean;
  readonly kyc: boolean;
  readonly assetsCount: number;
  readonly updatedDate: string | null;
}

export interface RugCheckRiskItem {
  readonly name: string;
  readonly description: string | null;
  readonly level: "danger" | "warn" | "info";
  readonly score: number;
}

export interface RugCheckSummaryData {
  readonly score: number | null;
  readonly scoreNormalised: number | null;
  readonly lpLockedPct: number | null;
  readonly risks: readonly RugCheckRiskItem[];
}

export interface SecurityData {
  readonly immunefi: ImmunefiBountyData | null;
  readonly rugcheck: RugCheckSummaryData | null;
}

export interface FinancialsChartPoint {
  /** UTC midnight timestamp in Unix milliseconds. */
  readonly ts: number;
  readonly feesUsd: number | null;
  readonly revenueUsd: number | null;
}

export interface FinancialsData {
  readonly protocolName: string;
  readonly slug: string;
  readonly category: string | null;
  readonly fees24hUsd: number | null;
  readonly feesChange1dPct: number | null;
  readonly fees7dUsd: number | null;
  readonly fees30dUsd: number | null;
  readonly revenue24hUsd: number | null;
  readonly revenueChange1dPct: number | null;
  readonly revenue7dUsd: number | null;
  readonly revenue30dUsd: number | null;
  readonly series: readonly FinancialsChartPoint[];
  readonly source: "defillama";
}

export interface TokenFundamentalsResponse {
  readonly mint: string | null;
  readonly symbol: string;
  readonly name: string;
  readonly coingeckoId: string | null;
  readonly tokenomics: TokenomicsData;
  readonly security: SecurityData;
  readonly financials: FinancialsData | null;
  readonly observedAt: UnixMs;
}
