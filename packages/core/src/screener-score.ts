/**
 * Pennysia Screener Model: deterministic 0-100 composite score & verdict engine.
 * Computed locally by Pennysia from observed CoinGecko metrics — NOT a CoinGecko API field.
 * Hard gates (Stage 2) always override the composite score (Stage 3).
 */
import {
  type AssetProfile,
  classifyAssetProfile,
  evaluateHardGates,
  isRegulatedIssuerAsset,
  PENNYSIA_MODEL_LABEL,
  SCREENER_THRESHOLDS,
  type ScreenerEvaluation,
  type ScreenerGateResult,
  type ScreenerIntelInput,
  type ScreenerScoreBreakdown,
  type ScreenerScoreInput,
  type ScreenerVerdict,
} from "./screener-gates";

export {
  type AssetProfile,
  classifyAssetProfile,
  evaluateHardGates,
  isRegulatedIssuerAsset,
  PENNYSIA_MODEL_LABEL,
  SCREENER_THRESHOLDS,
  type ScreenerEvaluation,
  type ScreenerGateResult,
  type ScreenerIntelInput,
  type ScreenerScoreBreakdown,
  type ScreenerScoreInput,
  type ScreenerVerdict,
};

function tiered(value: number | null, steps: readonly (readonly [number, number])[]): number {
  if (value === null || !Number.isFinite(value) || value <= 0) return 0;
  for (const [min, pts] of steps) {
    if (value >= min) return pts;
  }
  return 0;
}

const LIQ_STEPS: Readonly<Record<AssetProfile, readonly (readonly [number, number])[]>> = {
  tokenized_stock: [
    [500_000, 30],
    [200_000, 24],
    [75_000, 18],
    [20_000, 10],
  ],
  reviewed: [
    [2_000_000, 30],
    [500_000, 25],
    [150_000, 18],
    [50_000, 10],
  ],
  long_tail: [
    [1_000_000, 30],
    [250_000, 24],
    [100_000, 17],
    [25_000, 9],
  ],
};

const VOL_STEPS: Readonly<Record<AssetProfile, readonly (readonly [number, number])[]>> = {
  tokenized_stock: [
    [250_000, 15],
    [50_000, 11],
    [10_000, 7],
    [2_500, 4],
  ],
  reviewed: [
    [5_000_000, 15],
    [1_000_000, 12],
    [250_000, 8],
    [50_000, 4],
  ],
  long_tail: [
    [1_000_000, 15],
    [250_000, 12],
    [75_000, 8],
    [10_000, 4],
  ],
};

function scoreTurnover(profile: AssetProfile, ratio: number | null): number {
  if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return 0;
  if (profile === "tokenized_stock") {
    return ratio >= 0.25 ? 10 : ratio >= 0.08 ? 7 : ratio >= 0.02 ? 4 : 1;
  }
  if (ratio >= 0.5 && ratio <= 15) return 10;
  if (ratio > 15 && ratio <= 50) return 7;
  if (ratio >= 0.2) return 6;
  if (ratio > 50) return 4;
  return 2;
}

function scoreFlow(
  profile: AssetProfile,
  buyPressurePct: number | null,
  change1hPct: number | null,
  change24hPct: number | null,
): number {
  const bpPts =
    buyPressurePct === null || !Number.isFinite(buyPressurePct)
      ? 0
      : buyPressurePct >= 58
        ? 15
        : buyPressurePct >= 50
          ? 11
          : buyPressurePct >= 42
            ? 6
            : buyPressurePct >= 30
              ? 2
              : 0;
  let momPts = 0;
  if (change24hPct !== null && Number.isFinite(change24hPct)) {
    if (profile === "tokenized_stock") {
      momPts =
        change24hPct >= 0.5 && change24hPct <= 15
          ? 10
          : change24hPct >= -3 && change24hPct < 0.5
            ? 7
            : change24hPct > 15
              ? 6
              : change24hPct >= -10
                ? 3
                : 0;
    } else {
      const h1Ok = change1hPct === null || !Number.isFinite(change1hPct) || change1hPct >= -2;
      momPts =
        change24hPct >= 2 && change24hPct <= 40 && h1Ok
          ? 10
          : change24hPct >= -5 && change24hPct < 2
            ? 7
            : change24hPct > 40
              ? 5
              : change24hPct >= -15
                ? 3
                : 0;
    }
  }
  return bpPts + momPts;
}

function scoreMaturity(input: ScreenerScoreInput): number {
  const { assetProfile, ageHours, buyers24h, intel } = input;
  const validAge =
    ageHours !== null && Number.isFinite(ageHours) && ageHours >= 0 ? ageHours : null;
  if (
    intel !== null &&
    intel !== undefined &&
    intel.gtScore !== null &&
    Number.isFinite(intel.gtScore)
  ) {
    const gtPts = intel.gtScore >= 75 ? 14 : intel.gtScore >= 60 ? 10 : intel.gtScore >= 45 ? 5 : 0;
    const bonus =
      assetProfile !== "long_tail"
        ? 6
        : tiered(validAge, [
            [168, 6],
            [24, 4],
            [6, 2],
          ]);
    return gtPts + bonus;
  }
  if (assetProfile !== "long_tail") {
    const ageBonus = validAge === null ? 4 : validAge >= 168 ? 8 : validAge >= 24 ? 5 : 2;
    return 12 + ageBonus;
  }
  const agePts = tiered(validAge, [
    [720, 14],
    [168, 11],
    [24, 7],
    [6, 3],
  ]);
  const buyerPts = tiered(buyers24h, [
    [200, 6],
    [50, 4],
    [15, 2],
  ]);
  return agePts + buyerPts;
}

/** Evaluates hard gates and Pennysia's 0-100 composite score for a screened Solana pool. */
export function evaluateScreenerPool(input: ScreenerScoreInput): ScreenerEvaluation {
  const gates = evaluateHardGates(input);
  const failed = gates.filter((g) => !g.passed);
  const hardGateFailed = failed.length > 0;

  const breakdown: ScreenerScoreBreakdown = {
    liquidity: tiered(input.reserveUsd, LIQ_STEPS[input.assetProfile]),
    activity:
      tiered(input.volume24hUsd, VOL_STEPS[input.assetProfile]) +
      scoreTurnover(input.assetProfile, input.turnoverRatio),
    flow: scoreFlow(
      input.assetProfile,
      input.buyPressurePct,
      input.change1hPct,
      input.change24hPct,
    ),
    maturity: scoreMaturity(input),
  };
  const score = breakdown.liquidity + breakdown.activity + breakdown.flow + breakdown.maturity;
  const t = SCREENER_THRESHOLDS[input.assetProfile];

  const verdict: ScreenerVerdict = hardGateFailed
    ? "avoid"
    : score >= t.actionableScore
      ? "actionable"
      : score >= t.watchScore
        ? "watch"
        : "avoid";

  const firedRules: string[] = [];
  for (const g of failed) firedRules.push(`${g.label} FAIL`);
  if (!hardGateFailed) firedRules.push(`All ${gates.length} gates passed`);
  if (input.assetProfile === "tokenized_stock") firedRules.push("Stock thresholds");
  if (input.regulatedIssuer) firedRules.push("Regulated issuer");
  if (breakdown.liquidity >= 24) firedRules.push("Deep reserve");
  if (breakdown.flow >= 20) firedRules.push("Constructive flow");
  if (
    input.intel?.gtScore !== null &&
    input.intel?.gtScore !== undefined &&
    Number.isFinite(input.intel.gtScore)
  ) {
    firedRules.push(`GT ${input.intel.gtScore.toFixed(0)}`);
  }

  const summary = hardGateFailed
    ? `Forced Avoid: ${failed.map((g) => g.reason).join("; ")}.`
    : verdict === "actionable"
      ? `Passed all ${gates.length} hard gates with Pennysia score ${score}/100 (≥ ${t.actionableScore}).`
      : verdict === "watch"
        ? `Passed hard gates; Pennysia score ${score}/100 is in Watch band (${t.watchScore}–${t.actionableScore - 1}).`
        : `Pennysia score ${score}/100 fell below Watch floor (${t.watchScore}).`;

  return {
    modelLabel: PENNYSIA_MODEL_LABEL,
    assetProfile: input.assetProfile,
    score,
    verdict,
    hardGateFailed,
    gates,
    breakdown,
    firedRules,
    summary,
  };
}
