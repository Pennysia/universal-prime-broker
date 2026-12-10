import { describe, expect, it } from "vitest";
import {
  decimals,
  isAddress,
  lamports,
  MAX_SLIPPAGE_BPS,
  mint,
  priceE18,
  raw,
  U64_MAX,
  unixMs,
  wallet,
} from "./amount";

describe("raw", () => {
  it("accepts canonical integers from 0 to 2^64 - 1", () => {
    expect(raw("0")).toBe(0n);
    expect(raw("1")).toBe(1n);
    expect(raw("18446744073709551615")).toBe(U64_MAX);
    expect(raw(U64_MAX)).toBe(U64_MAX);
  });

  it("refuses leading zeros, signs, decimals, spaces and exponents", () => {
    for (const bad of ["00", "01", "-1", "+1", "1.0", " 1", "1 ", "1e3", "", "0x10"]) {
      expect(() => raw(bad)).toThrow(RangeError);
    }
  });

  it("refuses values above u64", () => {
    expect(() => raw("18446744073709551616")).toThrow(RangeError);
    expect(() => raw("100000000000000000000")).toThrow(RangeError);
    expect(() => raw(U64_MAX + 1n)).toThrow(RangeError);
    expect(() => raw(-1n)).toThrow(RangeError);
  });

  it("applies the same bounds to lamports", () => {
    expect(lamports("5000")).toBe(5000n);
    expect(() => lamports("-5")).toThrow(RangeError);
  });
});

describe("addresses", () => {
  const SOL = "So11111111111111111111111111111111111111112";

  it("accepts 32-byte base58 addresses", () => {
    expect(mint(SOL)).toBe(SOL);
    expect(wallet("11111111111111111111111111111111")).toBe("11111111111111111111111111111111");
  });

  it("refuses bad base58 and the wrong length", () => {
    expect(isAddress("So1111111111111111111111111111111111111111O")).toBe(false);
    expect(isAddress("2g")).toBe(false);
    expect(isAddress(`${SOL}2`)).toBe(false);
    expect(() => mint("not an address")).toThrow(RangeError);
    // 44 characters of base58 that decode to more than 32 bytes
    expect(() => wallet("z".repeat(44))).toThrow(RangeError);
  });
});

describe("other units", () => {
  it("bounds decimals, times and prices", () => {
    expect(decimals(9)).toBe(9);
    expect(() => decimals(19)).toThrow(RangeError);
    expect(() => decimals(1.5)).toThrow(RangeError);
    expect(unixMs(1_796_923_268_000)).toBe(1_796_923_268_000);
    expect(() => unixMs(-1)).toThrow(RangeError);
    expect(() => priceE18(0n)).toThrow(RangeError);
    expect(MAX_SLIPPAGE_BPS).toBe(1000);
  });
});
