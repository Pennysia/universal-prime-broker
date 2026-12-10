import { describe, expect, it } from "vitest";
import {
  accountRent,
  baseFee,
  priorityFee,
  SOL_MINT,
  SOL_RESERVE_LAMPORTS,
  thirdPartyFee,
  tipFee,
} from "./fees";
import { checkFunds, type FundsInput } from "./funds";
import { lamports, mint, raw } from "./model/amount";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PUMP = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");

/** base 5,000 + priority 601 + tip 5,000 = 10,601 lamports. */
const NETWORK = [
  baseFee(1),
  priorityFee(lamports(601n), "estimated"),
  tipFee(lamports(5_000n), "tip"),
];
const SPL_RENT = accountRent(lamports(2_039_280n), true);
const TOKEN_2022_RENT = accountRent(lamports(2_074_080n), true);

function input(over: Partial<FundsInput>): FundsInput {
  return {
    sell: { mint: SOL_MINT, raw: raw("1000000000") },
    solLamports: lamports(2_000_000_000n),
    sellTokenBalance: null,
    fees: NETWORK,
    ...over,
  };
}

describe("checkFunds", () => {
  it("selling SOL: amount + fees + rent of the wSOL and output accounts + reserve", () => {
    const fees = [...NETWORK, SPL_RENT, SPL_RENT];
    const needed = 1_000_000_000n + 10_601n + 2n * 2_039_280n + SOL_RESERVE_LAMPORTS;
    expect(checkFunds(input({ fees, solLamports: lamports(needed) }))).toEqual({
      ok: true,
      solNeeded: needed,
      tokenNeeded: 0n,
    });
    expect(checkFunds(input({ fees, solLamports: lamports(needed - 1n) }))).toEqual({
      ok: false,
      reason: "insufficient_sol",
      needed,
      available: needed - 1n,
    });
  });

  it("selling a token: the token balance covers the amount, SOL covers fees and reserve", () => {
    const sell = { mint: USDC, raw: raw("5000000") };
    const enough = input({
      sell,
      sellTokenBalance: raw("5000000"),
      solLamports: lamports(10_010_601n),
    });
    expect(checkFunds(enough)).toEqual({
      ok: true,
      solNeeded: 10_010_601n,
      tokenNeeded: 5_000_000n,
    });
    const short = input({ sell, sellTokenBalance: raw("4999999") });
    expect(checkFunds(short)).toEqual({
      ok: false,
      reason: "insufficient_token",
      needed: 5_000_000n,
      available: 4_999_999n,
    });
  });

  it("a missing sell account has no balance; a missing output account costs its rent", () => {
    const sell = { mint: USDC, raw: raw("1") };
    expect(checkFunds(input({ sell, sellTokenBalance: null }))).toMatchObject({
      ok: false,
      reason: "insufficient_token",
      available: 0n,
    });
    const withAta = input({ sell, sellTokenBalance: raw("1"), fees: [...NETWORK, SPL_RENT] });
    expect(checkFunds(withAta)).toMatchObject({
      ok: true,
      solNeeded: 10_601n + 2_039_280n + SOL_RESERVE_LAMPORTS,
    });
  });

  it("uses the actual Token-2022 rent, not the SPL figure", () => {
    const sell = { mint: SOL_MINT, raw: raw("100000000") };
    const fees = [...NETWORK, SPL_RENT, TOKEN_2022_RENT];
    const needed = 100_000_000n + 10_601n + 2_039_280n + 2_074_080n + SOL_RESERVE_LAMPORTS;
    expect(checkFunds(input({ sell, fees, solLamports: lamports(needed) })).ok).toBe(true);
    expect(checkFunds(input({ sell, fees, solLamports: lamports(needed - 34_800n) })).ok).toBe(
      false,
    );
  });

  it("adds wallet-paid fees in the sell mint to the token need and ignores others' fees", () => {
    const sell = { mint: PUMP, raw: raw("1000") };
    const fees = [
      ...NETWORK,
      thirdPartyFee({ mint: PUMP, raw: raw("10") }, "taker"),
      thirdPartyFee({ mint: PUMP, raw: raw("99") }, "taker", "exact", "other"),
      baseFee(1, "other"),
    ];
    expect(checkFunds(input({ sell, fees, sellTokenBalance: raw("1009") }))).toMatchObject({
      ok: false,
      needed: 1_010n,
    });
    expect(checkFunds(input({ sell, fees, sellTokenBalance: raw("1010") }))).toMatchObject({
      ok: true,
      solNeeded: 10_601n + SOL_RESERVE_LAMPORTS,
    });
  });
});
