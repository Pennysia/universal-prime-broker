/**
 * Amounts, units and addresses as branded types. Every token amount is a bigint from end to
 * end; the constructors below are the only way in, and they refuse anything out of range.
 */
import { base58Decode } from "./base58";

declare const BRAND: unique symbol;
export type Brand<T, N extends string> = T & { readonly [BRAND]: N };

/** Smallest units of a mint, 0 ≤ x ≤ 2^64 − 1. */
export type Raw = Brand<bigint, "Raw">;
export type Lamports = Brand<bigint, "Lamports">;
export type MicroLamportsPerCu = Brand<bigint, "MicroLamportsPerCu">;
/** US dollars × 10^18, signed. */
export type UsdE18 = Brand<bigint, "UsdE18">;
/** Quote units per WHOLE base token × 10^18, > 0. */
export type PriceE18 = Brand<bigint, "PriceE18">;
/** Hundredths of a basis point; 1_000_000n = 100 %. Signed. */
export type CentiBps = Brand<bigint, "CentiBps">;
/** A token mint address (base58, 32 bytes). */
export type Mint = Brand<string, "Mint">;
/** A wallet address (base58, 32 bytes). */
export type Wallet = Brand<string, "Wallet">;
/** Milliseconds since the Unix epoch: a time, not an amount. */
export type UnixMs = Brand<number, "UnixMs">;

export interface TokenAmount {
  mint: Mint;
  raw: Raw;
}

/** A price whose unit is part of the value: `value` quote units per whole `base` token. */
export interface Price {
  value: PriceE18;
  base: Mint;
  quote: Mint | "usd";
}

export interface TokenInfo {
  mint: Mint;
  symbol: string;
  name: string;
  /** 0..18 */
  decimals: number;
  program: "spl-token" | "token-2022";
  coingeckoId: string | null;
  logoUrl: string | null;
  /** Pinned GeckoTerminal pool, live-verified. */
  referencePool: string | null;
}

export const U64_MAX = 2n ** 64n - 1n;
export const E18 = 10n ** 18n;
export const MAX_DECIMALS = 18;
/** The highest slippage a user may choose: 10 %. One constant, used everywhere. */
export const MAX_SLIPPAGE_BPS = 1000;

const RAW_TEXT = /^(0|[1-9]\d{0,19})$/;

function u64(value: string | bigint, what: string): bigint {
  let n: bigint;
  if (typeof value === "bigint") {
    n = value;
  } else {
    if (!RAW_TEXT.test(value)) throw new RangeError(`${what}: not a canonical integer`);
    n = BigInt(value);
  }
  if (n < 0n || n > U64_MAX) throw new RangeError(`${what}: outside 0..2^64-1`);
  return n;
}

/** A raw token amount from a canonical decimal string (no sign, no leading zeros) or a bigint. */
export function raw(value: string | bigint): Raw {
  return u64(value, "raw") as Raw;
}

export function lamports(value: string | bigint): Lamports {
  return u64(value, "lamports") as Lamports;
}

export function microLamportsPerCu(value: string | bigint): MicroLamportsPerCu {
  return u64(value, "microLamportsPerCu") as MicroLamportsPerCu;
}

/** A positive price scaled by 10^18. Decimal parsing lives in the core math. */
export function priceE18(value: bigint): PriceE18 {
  if (value <= 0n) throw new RangeError("priceE18: must be > 0");
  return value as PriceE18;
}

export function usdE18(value: bigint): UsdE18 {
  return value as UsdE18;
}

export function centiBps(value: bigint): CentiBps {
  return value as CentiBps;
}

/** A time in ms; refuses negatives and non-integers. */
export function unixMs(value: number): UnixMs {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("unixMs: not a time");
  return value as UnixMs;
}

/** True when `text` is base58 for exactly 32 bytes (a Solana address). */
export function isAddress(text: string): boolean {
  if (text.length < 32 || text.length > 44) return false;
  return base58Decode(text)?.length === 32;
}

export function mint(text: string): Mint {
  if (!isAddress(text)) throw new RangeError("mint: not a 32-byte base58 address");
  return text as Mint;
}

export function wallet(text: string): Wallet {
  if (!isAddress(text)) throw new RangeError("wallet: not a 32-byte base58 address");
  return text as Wallet;
}

export function decimals(value: number): number {
  if (!Number.isInteger(value) || value < 0 || value > MAX_DECIMALS) {
    throw new RangeError("decimals: outside 0..18");
  }
  return value;
}
