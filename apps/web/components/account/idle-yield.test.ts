import type { WalletBalances } from "@upb/core/contract/balances";
import { lamports, raw, unixMs, wallet } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { describe, expect, it } from "vitest";
import { enrichTokens } from "../../lib/market/catalog";
import { computeIdleYieldPlan, IDLE_SOL_GAS_RESERVE_LAMPORTS } from "./idle-yield";

const WALLET = wallet("11111111111111111111111111111112");

describe("idle-yield plan", () => {
  const sol = REVIEWED_TOKENS.find((t) => t.symbol === "SOL");
  const jito = REVIEWED_TOKENS.find((t) => t.symbol === "JitoSOL");
  const msol = REVIEWED_TOKENS.find((t) => t.symbol === "mSOL");
  if (!sol || !jito || !msol) throw new Error("expected core tokens");

  const tokens = enrichTokens(REVIEWED_TOKENS, [
    {
      mint: sol.mint,
      priceUsd: 60,
      change1hPct: 0,
      change24hPct: 2,
      change7dPct: 5,
      marketCapUsd: 35e9,
      volume24hUsd: 2e9,
      high24hUsd: 62,
      low24hUsd: 58,
      sparkline7d: null,
      observedAt: 1,
    },
    {
      mint: jito.mint,
      priceUsd: 78,
      change1hPct: 0,
      change24hPct: 2,
      change7dPct: 5,
      marketCapUsd: 600e6,
      volume24hUsd: 9e6,
      liquidityUsd: 560e6,
      high24hUsd: 80,
      low24hUsd: 75,
      sparkline7d: null,
      observedAt: 1,
    },
    {
      mint: msol.mint,
      priceUsd: 84,
      change1hPct: 0,
      change24hPct: 2,
      change7dPct: 5,
      marketCapUsd: 130e6,
      volume24hUsd: 1e6,
      liquidityUsd: 126e6,
      high24hUsd: 85,
      low24hUsd: 82,
      sparkline7d: null,
      observedAt: 1,
    },
  ]);

  it("reserves 0.05 SOL gas buffer, detects idle SOL >= 0.5 SOL, and computes live SOL/LST ratios", () => {
    const lowSol: WalletBalances = {
      owner: WALLET,
      lamports: lamports(200_000_000n),
      tokens: {},
      fetchedAt: unixMs(1),
    };
    expect(computeIdleYieldPlan(lowSol, tokens)).toBeNull();

    const idleSol: WalletBalances = {
      owner: WALLET,
      lamports: lamports(2_500_000_000n),
      tokens: { [jito.mint]: raw(1_000_000_000n) },
      fetchedAt: unixMs(1),
    };
    const plan = computeIdleYieldPlan(idleSol, tokens);
    expect(plan).not.toBeNull();
    expect(plan?.stakeableLamports).toBe(2_500_000_000n - IDLE_SOL_GAS_RESERVE_LAMPORTS);
    expect(plan?.existingLstCount).toBe(1);
    expect(plan?.existingLstUsd).toBeCloseTo(78, 2);
    const jitoOpt = plan?.options.find((o) => o.symbol === "JitoSOL");
    expect(jitoOpt?.solPerLst).toBeCloseTo(1.3, 4);
    expect(jitoOpt?.liquidityUsd).toBe(560e6);
  });
});
