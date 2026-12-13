/**
 * Hard-gate checks and asset profile thresholds for the Pennysia Screener Model.
 * Pure, deterministic evaluation over observed CoinGecko pool & token metrics.
 * Failing any hard gate always forces an "avoid" verdict regardless of composite score.
 */

export const PENNYSIA_MODEL_LABEL = "Pennysia Screener Model" as const;

export type ScreenerVerdict = "actionable" | "watch" | "avoid";
export type AssetProfile = "tokenized_stock" | "reviewed" | "long_tail";

export interface ScreenerGateResult {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly reason: string;
}

export interface ScreenerScoreBreakdown {
  readonly liquidity: number;
  readonly activity: number;
  readonly flow: number;
  readonly maturity: number;
}

export interface ScreenerEvaluation {
  readonly modelLabel: typeof PENNYSIA_MODEL_LABEL;
  readonly assetProfile: AssetProfile;
  readonly score: number;
  readonly verdict: ScreenerVerdict;
  readonly hardGateFailed: boolean;
  readonly gates: readonly ScreenerGateResult[];
  readonly breakdown: ScreenerScoreBreakdown;
  readonly firedRules: readonly string[];
  readonly summary: string;
}

export interface ScreenerIntelInput {
  readonly gtScore: number | null;
  readonly isHoneypot: "yes" | "no" | "unknown" | null;
  readonly mintAuthority: "yes" | "no" | null;
  readonly freezeAuthority: "yes" | "no" | null;
  readonly top10Pct: number | null;
}

export interface ScreenerScoreInput {
  readonly assetProfile: AssetProfile;
  readonly regulatedIssuer?: boolean;
  readonly reserveUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly turnoverRatio: number | null;
  readonly buyPressurePct: number | null;
  readonly buys24h: number | null;
  readonly sells24h: number | null;
  readonly buyers24h: number | null;
  readonly change1hPct: number | null;
  readonly change24hPct: number | null;
  readonly ageHours: number | null;
  readonly intel?: ScreenerIntelInput | null;
}

export interface ProfileThresholds {
  readonly minLiquidityUsd: number;
  readonly minVolume24hUsd: number;
  readonly maxCrash24hPct: number;
  readonly minGtScore: number;
  readonly actionableScore: number;
  readonly watchScore: number;
}

export const SCREENER_THRESHOLDS: Readonly<Record<AssetProfile, ProfileThresholds>> = {
  tokenized_stock: {
    minLiquidityUsd: 20_000,
    minVolume24hUsd: 2_500,
    maxCrash24hPct: -30,
    minGtScore: 35,
    actionableScore: 65,
    watchScore: 45,
  },
  reviewed: {
    minLiquidityUsd: 50_000,
    minVolume24hUsd: 15_000,
    maxCrash24hPct: -40,
    minGtScore: 45,
    actionableScore: 70,
    watchScore: 45,
  },
  long_tail: {
    minLiquidityUsd: 25_000,
    minVolume24hUsd: 10_000,
    maxCrash24hPct: -45,
    minGtScore: 45,
    actionableScore: 70,
    watchScore: 45,
  },
};

const REGULATED_STABLE_SYMBOLS: ReadonlySet<string> = new Set([
  "USDC",
  "USDT",
  "PYUSD",
  "USDG",
  "USD1",
  "USDS",
  "EURC",
  "CASH",
  "JUPUSD",
]);

/** Classifies a reviewed token into tokenized stock, reviewed blue-chip, or long-tail. */
export function classifyAssetProfile(
  token: { readonly coingeckoId: string | null } | null | undefined,
): AssetProfile {
  if (token === null || token === undefined) return "long_tail";
  const cg = token.coingeckoId?.toLowerCase() ?? "";
  if (cg.endsWith("-xstock") || cg.endsWith("-backpack-securities")) return "tokenized_stock";
  return "reviewed";
}

/** True for regulated tokenized securities and fiat-backed stablecoins with compliance custody. */
export function isRegulatedIssuerAsset(
  token: { readonly symbol: string; readonly coingeckoId: string | null } | null | undefined,
): boolean {
  if (token === null || token === undefined) return false;
  if (classifyAssetProfile(token) === "tokenized_stock") return true;
  return REGULATED_STABLE_SYMBOLS.has(token.symbol.toUpperCase());
}

function isFiniteNum(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function fmtUsdShort(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return `$${Math.round(v)}`;
}

/** Runs profile-aware Stage 2 hard gates over observed pool and optional on-chain token intel. */
export function evaluateHardGates(input: ScreenerScoreInput): readonly ScreenerGateResult[] {
  const t = SCREENER_THRESHOLDS[input.assetProfile];
  const gates: ScreenerGateResult[] = [];
  const buys = isFiniteNum(input.buys24h) && input.buys24h >= 0 ? input.buys24h : 0;
  const sells = isFiniteNum(input.sells24h) && input.sells24h >= 0 ? input.sells24h : 0;
  const totalTx = buys + sells;
  const reserve = isFiniteNum(input.reserveUsd) ? input.reserveUsd : null;
  const vol = isFiniteNum(input.volume24hUsd) ? input.volume24hUsd : null;
  const chg24 = isFiniteNum(input.change24hPct) ? input.change24hPct : null;
  const buyPct = isFiniteNum(input.buyPressurePct) ? input.buyPressurePct : null;
  const age = isFiniteNum(input.ageHours) && input.ageHours >= 0 ? input.ageHours : null;

  const liqPass = reserve !== null && reserve >= t.minLiquidityUsd;
  gates.push({
    id: "gate_min_liquidity",
    label: "Min liquidity",
    passed: liqPass,
    reason:
      reserve === null
        ? `Reserve missing (fails closed; requires ≥ ${fmtUsdShort(t.minLiquidityUsd)})`
        : liqPass
          ? `Reserve ${fmtUsdShort(reserve)} meets ${fmtUsdShort(t.minLiquidityUsd)} floor`
          : `Reserve ${fmtUsdShort(reserve)} below ${fmtUsdShort(t.minLiquidityUsd)} floor`,
  });

  const volPass = vol !== null && vol >= t.minVolume24hUsd;
  gates.push({
    id: "gate_min_volume",
    label: "Min 24h volume",
    passed: volPass,
    reason:
      vol === null
        ? `24h volume missing (fails closed; requires ≥ ${fmtUsdShort(t.minVolume24hUsd)})`
        : volPass
          ? `24h volume ${fmtUsdShort(vol)} meets ${fmtUsdShort(t.minVolume24hUsd)} floor`
          : `24h volume ${fmtUsdShort(vol)} below ${fmtUsdShort(t.minVolume24hUsd)} floor`,
  });

  const crashFail = chg24 !== null && chg24 <= t.maxCrash24hPct;
  gates.push({
    id: "gate_drawdown_guard",
    label: "24h drawdown guard",
    passed: !crashFail,
    reason: crashFail
      ? `24h drop ${chg24.toFixed(1)}% breached ${t.maxCrash24hPct}% guard`
      : "No severe 24h collapse detected",
  });

  if (input.assetProfile === "long_tail") {
    const dumpFail = totalTx >= 20 && buyPct !== null && buyPct <= 25;
    gates.push({
      id: "gate_sell_flow_guard",
      label: "Order-flow balance",
      passed: !dumpFail,
      reason: dumpFail
        ? `One-sided sell flow (${buyPct.toFixed(0)}% buys across ${totalTx} swaps)`
        : "Buy/sell flow within normal range",
    });

    const freshThinFail = age !== null && age < 2 && (reserve === null || reserve < 100_000);
    gates.push({
      id: "gate_fresh_pool_backing",
      label: "Fresh launch backing",
      passed: !freshThinFail,
      reason: freshThinFail
        ? `Pool under 2h old (${age.toFixed(1)}h) with under $100K reserve`
        : "Pool age and reserve backing acceptable",
    });
  }

  const intel = input.intel ?? null;
  if (intel !== null) {
    if (intel.isHoneypot !== null) {
      const hpPass = intel.isHoneypot !== "yes";
      gates.push({
        id: "gate_honeypot",
        label: "Honeypot check",
        passed: hpPass,
        reason:
          intel.isHoneypot === "yes"
            ? "Flagged as potential honeypot by CoinGecko onchain check"
            : intel.isHoneypot === "unknown"
              ? "CoinGecko honeypot check inconclusive (not flagged)"
              : "CoinGecko onchain data reports no honeypot flag",
      });
    }
    if (isFiniteNum(intel.gtScore)) {
      const gtPass = intel.gtScore >= t.minGtScore;
      gates.push({
        id: "gate_gt_score",
        label: "GT Score floor",
        passed: gtPass,
        reason: gtPass
          ? `GT Score ${intel.gtScore.toFixed(0)}/100 meets ${t.minGtScore} floor`
          : `GT Score ${intel.gtScore.toFixed(0)}/100 below ${t.minGtScore} floor`,
      });
    }
    if (input.assetProfile === "long_tail" && intel.freezeAuthority !== null) {
      const frzPass = intel.freezeAuthority !== "yes";
      gates.push({
        id: "gate_freeze_authority",
        label: "Freeze authority",
        passed: frzPass,
        reason: frzPass
          ? "Freeze authority revoked"
          : "Active freeze authority on unreviewed token",
      });
    }
    if (input.assetProfile === "long_tail" && isFiniteNum(intel.top10Pct)) {
      const whalePass = intel.top10Pct < 70;
      gates.push({
        id: "gate_whale_concentration",
        label: "Top-10 holder cap",
        passed: whalePass,
        reason: whalePass
          ? `Top-10 share ${intel.top10Pct.toFixed(1)}% below 70% long-tail cap`
          : `Top-10 wallets hold ${intel.top10Pct.toFixed(1)}% (≥ 70% unreviewed cap)`,
      });
    }
  }

  return gates;
}
