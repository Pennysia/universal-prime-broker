import { createHash } from "node:crypto";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { U64_MAX } from "../model/amount";
import { base58Decode, base58Encode } from "../model/base58";
import { isOnCurve } from "./on-curve";
import {
  CentiBpsSchema,
  DecimalsSchema,
  HttpsUrlSchema,
  MintSchema,
  PositiveRawSchema,
  PriceE18Schema,
  RawSchema,
  SignatureSchema,
  TakerSchema,
  UnixMsSchema,
  UsdE18Schema,
  WalletSchema,
} from "./primitives";

const ok = (schema: v.GenericSchema, input: unknown) => v.safeParse(schema, input).success;
const out = <T>(schema: v.GenericSchema<unknown, T>, input: unknown): T => v.parse(schema, input);

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWrKr8sAJmgZGa2Qf";

/** Program-derived address search, done here with node:crypto as an independent check. */
function findPda(seeds: Uint8Array[], program: string): [string, number] {
  for (let bump = 255; bump >= 0; bump--) {
    const hash = createHash("sha256");
    for (const seed of seeds) hash.update(seed);
    hash.update(Uint8Array.of(bump));
    hash.update(base58Decode(program) ?? new Uint8Array());
    hash.update("ProgramDerivedAddress");
    const bytes = new Uint8Array(hash.digest());
    if (!isOnCurve(bytes)) return [base58Encode(bytes), bump];
  }
  throw new Error("no bump");
}

describe("RawSchema", () => {
  it.each([
    ["0", 0n],
    ["1", 1n],
    ["18446744073709551615", U64_MAX],
  ])("accepts %s", (text, value) => {
    expect(out(RawSchema, text)).toBe(value);
  });

  it.each([
    "00",
    "007",
    "18446744073709551616",
    "99999999999999999999",
    "-1",
    "1e3",
    " 1",
    "1.0",
    "",
    "0x10",
  ])("refuses %j", (text) => {
    expect(ok(RawSchema, text)).toBe(false);
  });

  it("refuses non-strings, so a float never becomes an amount", () => {
    expect(ok(RawSchema, 5)).toBe(false);
    expect(ok(RawSchema, 5n)).toBe(false);
    expect(ok(RawSchema, null)).toBe(false);
  });

  it("PositiveRawSchema refuses zero", () => {
    expect(ok(PositiveRawSchema, "0")).toBe(false);
    expect(out(PositiveRawSchema, "12")).toBe(12n);
  });
});

describe("signed and positive integers", () => {
  it("CentiBps and UsdE18 are signed, canonical", () => {
    expect(out(CentiBpsSchema, "-1250")).toBe(-1250n);
    expect(out(UsdE18Schema, "0")).toBe(0n);
    for (const bad of ["-0", "+1", "01", "-01", "1.5", "9".repeat(61)]) {
      expect(ok(CentiBpsSchema, bad)).toBe(false);
    }
  });

  it("PriceE18 must be > 0", () => {
    expect(out(PriceE18Schema, "1000000000000000000")).toBe(10n ** 18n);
    expect(ok(PriceE18Schema, "0")).toBe(false);
    expect(ok(PriceE18Schema, "-5")).toBe(false);
  });
});

describe("addresses", () => {
  it("accepts a mint and refuses bad base58 or the wrong length", () => {
    expect(out(MintSchema, USDC)).toBe(USDC);
    expect(ok(MintSchema, "0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl")).toBe(false);
    expect(ok(MintSchema, USDC.slice(0, -2))).toBe(false);
    expect(ok(MintSchema, `${USDC}1`)).toBe(false);
    expect(ok(MintSchema, "")).toBe(false);
  });

  it("finds the known associated token account of (system program, USDC)", () => {
    // Reference value computed with @solana/kit getProgramDerivedAddress (bump 253).
    const seeds = [SYSTEM, TOKEN, USDC].map((a) => base58Decode(a) ?? new Uint8Array());
    expect(findPda(seeds, ATA_PROGRAM)).toEqual([
      "DjCPq5X1JVdPDCCxpu7fHdTDcDNrKjAouMPs78xKtPxG",
      253,
    ]);
  });

  it("refuses an off-curve taker but accepts it as a report wallet", () => {
    const pda = "DjCPq5X1JVdPDCCxpu7fHdTDcDNrKjAouMPs78xKtPxG";
    expect(ok(TakerSchema, pda)).toBe(false);
    expect(out(WalletSchema, pda)).toBe(pda);
  });

  it("accepts an on-curve taker", () => {
    // y = 0 decompresses to (√−1, 0): the system program id is on the curve.
    expect(out(TakerSchema, SYSTEM)).toBe(SYSTEM);
    expect(isOnCurve(new Uint8Array(31))).toBe(false);
  });

  it("refuses x = 0 with the sign bit set", () => {
    const one = new Uint8Array(32);
    one[0] = 1; // y = 1 → x = 0
    expect(isOnCurve(one)).toBe(true);
    one[31] = 0x80;
    expect(isOnCurve(one)).toBe(false);
  });

  it("signatures are 64 bytes of base58", () => {
    const sig = base58Encode(new Uint8Array(64).fill(7));
    expect(out(SignatureSchema, sig)).toBe(sig);
    expect(ok(SignatureSchema, USDC)).toBe(false);
  });
});

describe("other primitives", () => {
  it("unix ms is a non-negative safe integer", () => {
    expect(out(UnixMsSchema, 1_765_400_000_000)).toBe(1_765_400_000_000);
    for (const bad of [-1, 1.5, Number.NaN, 2 ** 53, "1"])
      expect(ok(UnixMsSchema, bad)).toBe(false);
  });

  it("decimals are 0..18", () => {
    expect(out(DecimalsSchema, 0)).toBe(0);
    expect(out(DecimalsSchema, 18)).toBe(18);
    for (const bad of [-1, 19, 6.5]) expect(ok(DecimalsSchema, bad)).toBe(false);
  });

  it("https URLs only, without credentials", () => {
    expect(ok(HttpsUrlSchema, "https://www.coingecko.com/en/api")).toBe(true);
    for (const bad of [
      "http://x.com",
      "javascript:alert(1)",
      "https://u:p@x.com",
      "https://u@x.com",
      "https://:p@x.com",
      "x",
    ]) {
      expect(ok(HttpsUrlSchema, bad)).toBe(false);
    }
  });
});
