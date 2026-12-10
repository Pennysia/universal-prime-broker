import { describe, expect, it } from "vitest";
import {
  accountRent,
  baseFee,
  countsAgainstUser,
  priorityFee,
  priorityLamports,
  SOL_MINT,
  thirdPartyFee,
  tipFee,
  withinPriorityCap,
} from "./fees";
import { type Lamports, lamports, microLamportsPerCu, mint, raw } from "./model/amount";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TIP_ACCOUNT = "4ACfpUFoaSD9bfPdeu6DBt89gB6ENTeHBXCAi87NhDEE";
const FEE_TAKER = "11111111111111111111111111111112";

describe("fee lines", () => {
  it("builds the base fee from the signature count", () => {
    expect(baseFee(1)).toEqual({
      kind: "base",
      amount: { mint: SOL_MINT, raw: 5_000n },
      basis: "exact",
      payer: "wallet",
      recoverable: false,
      to: null,
    });
    expect(baseFee(2).amount.raw).toBe(10_000n);
    expect(baseFee(1, "other").payer).toBe("other");
    for (const bad of [0, 128, 1.5]) expect(() => baseFee(bad)).toThrow(RangeError);
  });

  it("builds priority and tip lines in SOL", () => {
    const priority = priorityFee(
      priorityLamports(600_000, microLamportsPerCu(1_001n)),
      "estimated",
    );
    expect(priority).toMatchObject({ kind: "priority", basis: "estimated", recoverable: false });
    expect(priority.amount).toEqual({ mint: SOL_MINT, raw: 601n });
    const tip = tipFee(lamports(5_000n), TIP_ACCOUNT);
    expect(tip).toMatchObject({ kind: "tip", basis: "exact", to: TIP_ACCOUNT, payer: "wallet" });
    expect(tip.amount.raw).toBe(5_000n);
  });

  it("records actual rent, recoverable when the wallet can close the account", () => {
    const spl = accountRent(lamports(2_039_280n), true);
    expect(spl).toMatchObject({ kind: "account_rent", recoverable: true, basis: "exact" });
    expect(spl.amount).toEqual({ mint: SOL_MINT, raw: 2_039_280n });
    const token2022 = accountRent(lamports(2_074_080n), false);
    expect(token2022.amount.raw).toBe(2_074_080n);
    expect(countsAgainstUser(spl)).toBe(false);
    expect(countsAgainstUser(token2022)).toBe(true);
  });

  it("keeps third-party fees in the mint they were paid in, with the destination", () => {
    const line = thirdPartyFee({ mint: USDC, raw: raw("12345") }, FEE_TAKER, "reported");
    expect(line).toEqual({
      kind: "third_party",
      amount: { mint: USDC, raw: 12_345n },
      basis: "reported",
      payer: "wallet",
      recoverable: false,
      to: FEE_TAKER,
    });
  });

  it("counts only wallet-paid, non-recoverable lines against the user", () => {
    expect(countsAgainstUser(baseFee(1))).toBe(true);
    expect(countsAgainstUser(baseFee(1, "other"))).toBe(false);
    expect(countsAgainstUser(tipFee(lamports(5_000n), TIP_ACCOUNT, "exact", "other"))).toBe(false);
    expect(countsAgainstUser(accountRent(lamports(2_039_280n), true))).toBe(false);
  });

  it("refuses negative lamports", () => {
    expect(() => tipFee(-1n as Lamports, TIP_ACCOUNT)).toThrow(RangeError);
  });
});

const price = (n: bigint) => microLamportsPerCu(n);

describe("priorityLamports", () => {
  it.each([
    [1_000_000, 1_000_000n, 1_000_000n],
    [1_000_000, 1_000_001n, 1_000_001n],
    [1_400_000, 714_285n, 999_999n],
    [1_400_000, 714_286n, 1_000_001n],
    [600_000, 1_000n, 600n],
    [600_000, 1_001n, 601n],
    [200_000, 1n, 1n],
    [0, 5_000n, 0n],
    [200_000, 0n, 0n],
  ])("limit %s × %s µL/CU → %s lamports (rounded up)", (limit, p, lamports) => {
    expect(priorityLamports(limit, price(p))).toBe(lamports);
  });

  it("refuses limits outside 0..1,400,000 or not whole", () => {
    for (const limit of [-1, 1_400_001, 1.5, Number.NaN]) {
      expect(() => priorityLamports(limit, price(1n))).toThrow(RangeError);
    }
  });
});

describe("withinPriorityCap", () => {
  it("allows up to 1,000,000 lamports and no more", () => {
    expect(withinPriorityCap(priorityLamports(1_000_000, price(1_000_000n)))).toBe(true);
    expect(withinPriorityCap(priorityLamports(1_400_000, price(714_285n)))).toBe(true);
    expect(withinPriorityCap(priorityLamports(1_400_000, price(714_286n)))).toBe(false);
    expect(withinPriorityCap(priorityLamports(1_000_000, price(1_000_001n)))).toBe(false);
    expect(withinPriorityCap(-1n as Lamports)).toBe(false);
  });
});
