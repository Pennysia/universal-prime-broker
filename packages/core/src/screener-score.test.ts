import { describe, expect, it } from "vitest";
import {
  classifyAssetProfile,
  evaluateScreenerPool,
  isRegulatedIssuerAsset,
  PENNYSIA_MODEL_LABEL,
  type ScreenerScoreInput,
} from "./screener-score";

const STRONG_LONG_TAIL: ScreenerScoreInput = {
  assetProfile: "long_tail",
  reserveUsd: 1_200_000,
  volume24hUsd: 2_400_000,
  turnoverRatio: 2,
  buyPressurePct: 62,
  buys24h: 620,
  sells24h: 380,
  buyers24h: 260,
  change1hPct: 3.1,
  change24hPct: 12.4,
  ageHours: 900,
};

describe("Pennysia Screener Model (hard gates + 0-100 composite score)", () => {
  it("classifies tokenized stocks, reviewed blue-chips, regulated issuers, and long-tail tokens", () => {
    expect(classifyAssetProfile({ coingeckoId: "nvidia-xstock" })).toBe("tokenized_stock");
    expect(classifyAssetProfile({ coingeckoId: "tesla-backpack-securities" })).toBe(
      "tokenized_stock",
    );
    expect(classifyAssetProfile({ coingeckoId: "solana" })).toBe("reviewed");
    expect(classifyAssetProfile(null)).toBe("long_tail");

    expect(isRegulatedIssuerAsset({ symbol: "USDC", coingeckoId: "usd-coin" })).toBe(true);
    expect(isRegulatedIssuerAsset({ symbol: "NVDAx", coingeckoId: "nvidia-xstock" })).toBe(true);
    expect(isRegulatedIssuerAsset({ symbol: "SOL", coingeckoId: "solana" })).toBe(false);
    expect(isRegulatedIssuerAsset(null)).toBe(false);
  });

  it("scores a healthy high-conviction pool as Actionable with transparent breakdown", () => {
    const res = evaluateScreenerPool(STRONG_LONG_TAIL);
    expect(res.modelLabel).toBe(PENNYSIA_MODEL_LABEL);
    expect(res.hardGateFailed).toBe(false);
    expect(res.verdict).toBe("actionable");
    expect(res.score).toBe(100);
    expect(res.breakdown).toEqual({ liquidity: 30, activity: 25, flow: 25, maturity: 20 });
    expect(res.gates.every((g) => g.passed)).toBe(true);
  });

  it("forces Avoid regardless of high composite score whenever any hard gate fails", () => {
    // High-scoring long-tail pool that fails honeypot gate
    const honeypot = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      intel: {
        gtScore: 88,
        isHoneypot: "yes",
        mintAuthority: "no",
        freezeAuthority: "no",
        top10Pct: 18,
      },
    });
    expect(honeypot.score).toBe(100);
    expect(honeypot.hardGateFailed).toBe(true);
    expect(honeypot.verdict).toBe("avoid");
    expect(honeypot.firedRules).toContain("Honeypot check FAIL");

    // Active freeze authority on unreviewed long-tail token forces Avoid
    const frozen = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      intel: {
        gtScore: 85,
        isHoneypot: "no",
        mintAuthority: "no",
        freezeAuthority: "yes",
        top10Pct: 20,
      },
    });
    expect(frozen.score).toBe(100);
    expect(frozen.hardGateFailed).toBe(true);
    expect(frozen.verdict).toBe("avoid");
    expect(frozen.firedRules).toContain("Freeze authority FAIL");

    // 75% whale concentration on unreviewed long-tail token forces Avoid
    const whale = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      intel: {
        gtScore: 82,
        isHoneypot: "no",
        mintAuthority: "no",
        freezeAuthority: "no",
        top10Pct: 75,
      },
    });
    expect(whale.hardGateFailed).toBe(true);
    expect(whale.verdict).toBe("avoid");
    expect(whale.firedRules).toContain("Top-10 holder cap FAIL");

    // Ultra-fresh (<2h) pool with <$100K reserve forces Avoid
    const freshThin = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      reserveUsd: 40_000,
      ageHours: 0.8,
    });
    expect(freshThin.hardGateFailed).toBe(true);
    expect(freshThin.verdict).toBe("avoid");
    expect(freshThin.firedRules).toContain("Fresh launch backing FAIL");

    // One-sided sell dump on long-tail forces Avoid
    const dump = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      buyPressurePct: 18,
      buys24h: 18,
      sells24h: 82,
    });
    expect(dump.hardGateFailed).toBe(true);
    expect(dump.verdict).toBe("avoid");
    expect(dump.firedRules).toContain("Order-flow balance FAIL");
  });

  it("applies separate thresholds for tokenized stocks and reviewed blue-chips without custodial false-fails", () => {
    // Tokenized equity (e.g. NVDAx) with equity-appropriate $220K reserve, $60K 24h vol, 0.27x turnover,
    // calm +1.4% move, issuer freeze authority active, and 88% issuer/custody top-10 share.
    const stock = evaluateScreenerPool({
      assetProfile: "tokenized_stock",
      regulatedIssuer: true,
      reserveUsd: 220_000,
      volume24hUsd: 60_000,
      turnoverRatio: 0.27,
      buyPressurePct: 54,
      buys24h: 45,
      sells24h: 38,
      buyers24h: 25,
      change1hPct: 0.2,
      change24hPct: 1.4,
      ageHours: 600,
      intel: {
        gtScore: 76,
        isHoneypot: "no",
        mintAuthority: "yes",
        freezeAuthority: "yes",
        top10Pct: 88,
      },
    });
    expect(stock.hardGateFailed).toBe(false);
    expect(stock.verdict).toBe("actionable");
    expect(stock.score).toBeGreaterThanOrEqual(65);
    expect(stock.firedRules).toContain("Stock thresholds");

    // Reviewed blue-chip (e.g. SOL / JUP) with 72% top-10 share (exchange/staking/treasury vaults)
    const bluechip = evaluateScreenerPool({
      assetProfile: "reviewed",
      reserveUsd: 8_000_000,
      volume24hUsd: 25_000_000,
      turnoverRatio: 3.1,
      buyPressurePct: 55,
      buys24h: 5500,
      sells24h: 4500,
      buyers24h: 2100,
      change1hPct: 1.2,
      change24hPct: 4.5,
      ageHours: 5000,
      intel: {
        gtScore: 91,
        isHoneypot: "no",
        mintAuthority: "no",
        freezeAuthority: "no",
        top10Pct: 72,
      },
    });
    expect(bluechip.hardGateFailed).toBe(false);
    expect(bluechip.verdict).toBe("actionable");
    expect(bluechip.score).toBeGreaterThanOrEqual(90);

    // Reviewed token in a micro rogue pool (<$50K reserve) still fails reviewed liquidity floor
    const microReviewed = evaluateScreenerPool({
      assetProfile: "reviewed",
      reserveUsd: 30_000,
      volume24hUsd: 100_000,
      turnoverRatio: 3.3,
      buyPressurePct: 60,
      buys24h: 100,
      sells24h: 60,
      buyers24h: 50,
      change1hPct: 1,
      change24hPct: 3,
      ageHours: 200,
    });
    expect(microReviewed.hardGateFailed).toBe(true);
    expect(microReviewed.verdict).toBe("avoid");
  });

  it("places moderate passing pools in Watch and fails closed when critical metrics are missing", () => {
    const watch = evaluateScreenerPool({
      assetProfile: "long_tail",
      reserveUsd: 40_000,
      volume24hUsd: 25_000,
      turnoverRatio: 0.62,
      buyPressurePct: 51,
      buys24h: 51,
      sells24h: 49,
      buyers24h: 35,
      change1hPct: -0.5,
      change24hPct: 0.2,
      ageHours: 48,
    });
    expect(watch.hardGateFailed).toBe(false);
    expect(watch.verdict).toBe("watch");
    expect(watch.score).toBeGreaterThanOrEqual(45);
    expect(watch.score).toBeLessThan(70);

    // Missing liquidity & volume fail closed -> Avoid with 0 points for missing pillars
    const missing = evaluateScreenerPool({
      assetProfile: "long_tail",
      reserveUsd: null,
      volume24hUsd: null,
      turnoverRatio: null,
      buyPressurePct: null,
      buys24h: null,
      sells24h: null,
      buyers24h: null,
      change1hPct: null,
      change24hPct: null,
      ageHours: null,
    });
    expect(missing.hardGateFailed).toBe(true);
    expect(missing.verdict).toBe("avoid");
    expect(missing.score).toBe(0);
    expect(missing.gates.filter((g) => !g.passed).map((g) => g.id)).toEqual([
      "gate_min_liquidity",
      "gate_min_volume",
    ]);

    // Non-finite inputs (NaN / Infinity) fail closed with 0 points and no "$NaN" text
    const nonFinite = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      reserveUsd: Number.NaN,
      volume24hUsd: Number.POSITIVE_INFINITY,
      turnoverRatio: Number.NaN,
      buyPressurePct: Number.NaN,
      change24hPct: Number.NaN,
      ageHours: Number.NaN,
      buyers24h: Number.POSITIVE_INFINITY,
    });
    expect(nonFinite.hardGateFailed).toBe(true);
    expect(nonFinite.verdict).toBe("avoid");
    expect(nonFinite.score).toBe(0);
    expect(nonFinite.summary).not.toContain("NaN");

    // Inconclusive honeypot status ("unknown") uses truthful non-overstated wording
    const unknownHp = evaluateScreenerPool({
      ...STRONG_LONG_TAIL,
      intel: {
        gtScore: 80,
        isHoneypot: "unknown",
        mintAuthority: "no",
        freezeAuthority: "no",
        top10Pct: 20,
      },
    });
    const hpGate = unknownHp.gates.find((g) => g.id === "gate_honeypot");
    expect(hpGate?.passed).toBe(true);
    expect(hpGate?.reason).toContain("inconclusive");
  });
});
