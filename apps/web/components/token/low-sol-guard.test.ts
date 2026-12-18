import { lamports, wallet as toWallet, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { assessSolGasReserve } from "./low-sol-guard";

describe("low-sol-guard", () => {
  const base = {
    owner: toWallet("11111111111111111111111111111112"),
    tokens: {},
    fetchedAt: unixMs(1_700_000_000_000),
  };

  it("flags wallets below 0.005 SOL and clears wallets above the reserve floor", () => {
    expect(assessSolGasReserve(null)).toBeNull();
    expect(assessSolGasReserve({ ...base, lamports: lamports(0n) })).toEqual({
      low: true,
      lamports: 0n,
      formattedSol: "0",
    });
    expect(assessSolGasReserve({ ...base, lamports: lamports(2_500_000n) })).toEqual({
      low: true,
      lamports: 2_500_000n,
      formattedSol: "0.0025",
    });
    expect(assessSolGasReserve({ ...base, lamports: lamports(5_000_000n) })).toEqual({
      low: false,
      lamports: 5_000_000n,
      formattedSol: "0.005",
    });
  });
});
