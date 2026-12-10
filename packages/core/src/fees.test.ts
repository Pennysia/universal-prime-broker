import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as C from "./fees";
import {
  accountRent,
  baseFee,
  countsAgainstUser,
  type DecimalsLookup,
  netOut,
  netOutFor,
  priorityFee,
  priorityLamports,
  SOL_MINT,
  thirdPartyFee,
  tipFee,
  withinPriorityCap,
} from "./fees";
import {
  type Lamports,
  lamports,
  type Mint,
  microLamportsPerCu,
  mint,
  type Price,
  type PriceE18,
  type Raw,
  raw,
  U64_MAX,
  type UnixMs,
  unixMs,
} from "./model/amount";
import type { FeeLine, NetOutFn, PriceLookup } from "./model/fees";
import { MAX_AGE_MS, type Observed } from "./model/observed";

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

describe("netOut", () => {
  const NOW = unixMs(Date.UTC(2026, 11, 10, 12, 0, 0));
  const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  const E18 = 10n ** 18n;
  const DECIMALS: Record<string, number> = { [SOL_MINT]: 9, [USDC]: 6, [BONK]: 5 };
  const decimals: DecimalsLookup = (m) => DECIMALS[m] ?? null;

  function observed(base: Mint, quote: Price["quote"], value: bigint, age = 1_000) {
    const price: Price = { value: value as PriceE18, base, quote };
    const o: Observed<Price> = {
      value: price,
      source: { id: "coingecko", endpoint: "simple token price" },
      observedAt: (NOW - age) as UnixMs,
      fetchedAt: NOW,
    };
    return o;
  }

  function lookup(...known: Observed<Price>[]): PriceLookup {
    return (base, quote) =>
      known.find((o) => o.value.base === base && o.value.quote === quote) ?? null;
  }

  const solUsdc = observed(SOL_MINT, USDC, 150n * E18);
  const usdcOut = (n: bigint) => ({ mint: USDC, raw: raw(n) });

  it("converts SOL fees into the output mint, rounded against the user", () => {
    const fees = [baseFee(1), priorityFee(lamports(601n), "exact")];
    const result = netOut(usdcOut(1_000_000n), fees, lookup(solUsdc), NOW, decimals);
    // 5,601 lamports × 150 USDC/SOL = 840.15 raw USDC → 841
    expect(result).toEqual({ gross: 1_000_000n, fees: 841n, net: 999_159n, conversion: [solUsdc] });
  });

  it("accepts a fee price exactly MAX_AGE_MS.feeConversion old, and refuses one 1 ms older", () => {
    const fees = [baseFee(1)];
    const edge = observed(SOL_MINT, USDC, 150n * E18, MAX_AGE_MS.feeConversion);
    expect(netOut(usdcOut(1_000_000n), fees, lookup(edge), NOW, decimals)).toEqual({
      gross: 1_000_000n,
      fees: 750n,
      net: 999_250n,
      conversion: [edge],
    });
    const over = observed(SOL_MINT, USDC, 150n * E18, MAX_AGE_MS.feeConversion + 1);
    expect(netOut(usdcOut(1_000_000n), fees, lookup(over), NOW, decimals).net).toBeNull();
    // older than the shop's display window, still fresh enough to convert a fee
    expect(MAX_AGE_MS.feeConversion).toBeGreaterThan(MAX_AGE_MS.shopDisplay);
  });

  it("goes through two USD prices when no direct price is known", () => {
    const solUsd = observed(SOL_MINT, "usd", 150n * E18);
    const bonkUsd = observed(BONK, "usd", 20n * 10n ** 12n); // $0.00002
    const result = netOut(
      { mint: BONK, raw: raw(10n ** 12n) },
      [tipFee(lamports(5_000n), "tip")],
      lookup(solUsd, bonkUsd),
      NOW,
      decimals,
    );
    // 5,000 lamports = $0.00075 = 37.5 BONK = 3,750,000 raw at 5 decimals
    expect(result.fees).toBe(3_750_000n);
    expect(result.conversion).toEqual([solUsd, bonkUsd]);
  });

  it("needs no price when the output mint is SOL or the fee is in the output mint", () => {
    const fees = [baseFee(1), thirdPartyFee({ mint: SOL_MINT, raw: raw(10_000n) }, "x")];
    const result = netOut({ mint: SOL_MINT, raw: raw(1_000_000n) }, fees, lookup(), NOW, decimals);
    expect(result).toEqual({ gross: 1_000_000n, fees: 15_000n, net: 985_000n, conversion: [] });
  });

  it("is null, never 0, when a counted fee cannot be priced", () => {
    const unpriced = { gross: 1_000_000n, fees: null, net: null, conversion: [] };
    const fees = [baseFee(1)];
    expect(netOut(usdcOut(1_000_000n), fees, lookup(), NOW, decimals)).toEqual(unpriced);
    const stale = observed(SOL_MINT, USDC, 150n * E18, MAX_AGE_MS.feeConversion + 1);
    expect(netOut(usdcOut(1_000_000n), fees, lookup(stale), NOW, decimals)).toEqual(unpriced);
    const ageUnknown: Observed<Price> = { ...solUsdc, observedAt: null };
    expect(netOut(usdcOut(1_000_000n), fees, lookup(ageUnknown), NOW, decimals)).toEqual(unpriced);
    const noDecimals: DecimalsLookup = () => null;
    expect(netOut(usdcOut(1_000_000n), fees, lookup(solUsdc), NOW, noDecimals)).toEqual(unpriced);
    // a lookup that answers with the wrong unit is not used
    const wrong = lookup(observed(SOL_MINT, BONK, 150n * E18));
    expect(netOut(usdcOut(1_000_000n), fees, (b) => wrong(b, BONK), NOW, decimals)).toEqual(
      unpriced,
    );
  });

  it("excludes recoverable rent and lines someone else pays, even when unpriced", () => {
    const fees = [accountRent(lamports(2_039_280n), true), baseFee(1, "other")];
    expect(netOut(usdcOut(500n), fees, lookup(), NOW, decimals)).toEqual({
      gross: 500n,
      fees: 0n,
      net: 500n,
      conversion: [],
    });
  });

  it("keeps the fees but leaves net null when they exceed the output, never 0", () => {
    const result = netOut(usdcOut(500n), [baseFee(1)], lookup(solUsdc), NOW, decimals);
    expect(result).toEqual({ gross: 500n, fees: 750n, net: null, conversion: [solUsdc] });
    // fees exactly equal to the output leave a net of exactly 0
    expect(netOut(usdcOut(750n), [baseFee(1)], lookup(solUsdc), NOW, decimals).net).toBe(0n);
  });

  it("binds the decimals into the model's four-argument NetOutFn", () => {
    const bound: NetOutFn = netOutFor(decimals);
    const fees = [baseFee(1), priorityFee(lamports(601n), "exact")];
    expect(bound(usdcOut(1_000_000n), fees, lookup(solUsdc), NOW)).toEqual(
      netOut(usdcOut(1_000_000n), fees, lookup(solUsdc), NOW, decimals),
    );
    expect(bound.length).toBe(4);
  });

  it("net = gross − Σ counted fees, exactly, for fees in the output mint", () => {
    const line = fc.record({
      raw: fc.bigInt({ min: 0n, max: 10n ** 15n }),
      payer: fc.constantFrom("wallet" as const, "other" as const),
      recoverable: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: U64_MAX }), fc.array(line), (gross, lines) => {
        const fees: FeeLine[] = lines.map((l) => ({
          kind: "third_party",
          amount: { mint: USDC, raw: l.raw as Raw },
          basis: "exact",
          payer: l.payer,
          recoverable: l.recoverable,
          to: "x",
        }));
        const counted = lines
          .filter((l) => l.payer === "wallet" && !l.recoverable)
          .reduce((sum, l) => sum + l.raw, 0n);
        const result = netOut(usdcOut(gross), fees, lookup(), NOW, decimals);
        expect(result.fees).toBe(counted);
        expect(result.net).toBe(counted > gross ? null : gross - counted);
      }),
    );
  });
});

describe("fee and rent constants", () => {
  it("match the design table", () => {
    expect(C.SOL_MINT).toBe("So11111111111111111111111111111111111111112");
    expect(C.SOL_DECIMALS).toBe(9);
    expect(C.BASE_FEE_LAMPORTS_PER_SIGNATURE).toBe(5_000n);
    expect(C.MICRO_LAMPORTS_PER_LAMPORT).toBe(1_000_000n);
    expect(C.MAX_COMPUTE_UNIT_LIMIT).toBe(1_400_000);
    expect(C.MIN_COMPUTE_UNIT_PRICE).toBe(1_000n);
    expect(C.MAX_PRIORITY_LAMPORTS).toBe(1_000_000n); // 0.001 SOL
    expect(C.TIP_MIN_LAMPORTS).toBe(5_000n);
    expect(C.TIP_MAX_LAMPORTS).toBe(10_000n);
    expect(C.SOL_RESERVE_LAMPORTS).toBe(10_000_000n); // 0.01 SOL
    expect(C.TOKEN_ACCOUNT_SIZE).toEqual({ "spl-token": 165, "token-2022": 170 });
  });

  it("are consistent with each other", () => {
    expect(C.TIP_MIN_LAMPORTS <= C.TIP_MAX_LAMPORTS).toBe(true);
    // the floor price at the full limit stays under the priority cap
    const atFloor = priorityLamports(C.MAX_COMPUTE_UNIT_LIMIT, C.MIN_COMPUTE_UNIT_PRICE);
    expect(withinPriorityCap(atFloor)).toBe(true);
    // rent at today's rate for each size: (size + 128) × 3,480 × 2 (fixtures only, never used)
    const rent = (size: number) => (BigInt(size) + 128n) * 3_480n * 2n;
    expect(rent(C.TOKEN_ACCOUNT_SIZE["spl-token"])).toBe(2_039_280n);
    expect(rent(C.TOKEN_ACCOUNT_SIZE["token-2022"])).toBe(2_074_080n);
  });
});
