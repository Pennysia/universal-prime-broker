import { type Mint, raw } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { describe, expect, it } from "vitest";
import { ourFloor, pairOf, QUOTE_QUERY, requirePair } from "./request";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** A valid address that is not on the reviewed list (the System program's id is all ones). */
const UNLISTED = "11111111111111111111111111111111";
/** An on-curve address (a wallet, not a PDA). */
const TAKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const base = { sell: SOL, buy: USDC, amount: "1000000000", slippageBps: "50" };

describe("QUOTE_QUERY", () => {
  const cases: [string, Record<string, string>, boolean][] = [
    ["minimal", base, true],
    ["with a taker", { ...base, taker: TAKER }, true],
    ["same mint", { ...base, buy: SOL }, false],
    ["zero amount", { ...base, amount: "0" }, false],
    ["leading zero", { ...base, amount: "01" }, false],
    ["above u64", { ...base, amount: "18446744073709551616" }, false],
    ["decimal amount", { ...base, amount: "1.5" }, false],
    ["zero slippage", { ...base, slippageBps: "0" }, false],
    ["slippage above 1000", { ...base, slippageBps: "1001" }, false],
    ["slippage at 1000", { ...base, slippageBps: "1000" }, true],
    ["fractional slippage", { ...base, slippageBps: "0.5" }, false],
    ["bad mint", { ...base, sell: "not-a-mint" }, false],
    ["unknown key", { ...base, extra: "1" }, false],
    ["missing amount", { sell: SOL, buy: USDC, slippageBps: "50" }, false],
  ];

  it.each(cases)("%s", (_name, query, ok) => {
    expect(QUOTE_QUERY.parse(query).ok).toBe(ok);
  });

  it("reads branded values and a null taker", () => {
    const parsed = QUOTE_QUERY.parse(base);
    if (!parsed.ok) throw new Error(parsed.issues.join("; "));
    expect(parsed.value).toEqual({
      sell: SOL,
      buy: USDC,
      amount: 1_000_000_000n,
      slippageBps: 50,
      taker: null,
    });
  });
});

describe("pairOf", () => {
  const cases: [string, string, string, string | null][] = [
    ["both reviewed", SOL, USDC, null],
    ["same mint", SOL, SOL, "same_mint"],
    ["sell not reviewed", UNLISTED, USDC, "sell_not_reviewed"],
    ["buy not reviewed", SOL, UNLISTED, "buy_not_reviewed"],
  ];

  it.each(cases)("%s", (_name, sell, buy, reason) => {
    const result = pairOf({ sell: sell as Mint, buy: buy as Mint });
    expect(result.ok ? null : result.reason).toBe(reason);
    if (result.ok) expect([result.pair.sell.decimals, result.pair.buy.decimals]).toEqual([9, 6]);
  });

  it("requirePair turns a refusal into a 400 with the reason", () => {
    try {
      requirePair({ sell: SOL as Mint, buy: UNLISTED as Mint });
      throw new Error("expected a refusal");
    } catch (thrown) {
      expect(thrown).toBeInstanceOf(ApiError);
      expect((thrown as ApiError).code).toBe("bad_request");
      expect((thrown as ApiError).detail).toEqual({ reason: "buy_not_reviewed" });
    }
  });
});

describe("ourFloor", () => {
  const cases: [bigint, number, bigint][] = [
    [10_000n, 50, 9_950n],
    [10_001n, 50, 9_950n], // 9,950.995 rounds down
    [1n, 1, 0n],
    [1_000_000n, 1000, 900_000n],
    [18_446_744_073_709_551_615n, 1, 18_444_899_399_302_180_659n],
  ];

  it.each(cases)("out %s at %s bps → %s", (out, bps, floor) => {
    expect(ourFloor(raw(out), { slippageBps: bps })).toBe(floor);
  });

  it("never exceeds the out it was taken from", () => {
    for (const bps of [1, 30, 50, 100, 1000]) {
      for (const out of [1n, 7n, 999n, 123_456_789n]) {
        expect(ourFloor(raw(out), { slippageBps: bps }) <= out).toBe(true);
      }
    }
  });
});
