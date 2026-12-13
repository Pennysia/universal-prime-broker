/**
 * Shared types, conservative bigint helpers, and little-endian byte codecs for direct
 * on-chain Solana AMM decoders, quote engines, and swap instruction builders.
 *
 * Pure module: zero I/O, zero environment access, exact bigint end-to-end.
 */
import { type Address, address, getAddressDecoder } from "@solana/kit";
import type { AccountRole } from "../types";

export type AmmVenueId =
  | "raydium-cpmm"
  | "raydium-amm-v4"
  | "pumpswap"
  | "meteora-damm-v2"
  | "meteora-damm-v1"
  | "dooar"
  | "omnipair"
  | "orca-whirlpool"
  | "raydium-clmm"
  | "pancakeswap"
  | "byreal"
  | "meteora-dlmm"
  | "meteora-dbc"
  | "pumpfun"
  | "metadao"
  | "saber"
  | "sanctum"
  | "sanctum-infinity"
  | "manifest"
  | "archer"
  | "deriverse"
  | "raydium-launchlab";

export type AmmFamily = "cpmm" | "clmm" | "dlmm" | "stableswap" | "orderbook";

export interface AmmQuoteInput {
  amountIn: bigint;
  slippageBps: bigint;
}

export interface AmmQuoteResult {
  amountOut: bigint;
  feeAmount: bigint;
  minOut: bigint;
  priceImpactBps: bigint;
}

export interface AmmPoolMeta {
  venue: AmmVenueId;
  family: AmmFamily;
  label: string;
  program: Address;
  source: string;
}

export const U32_MAX = 0xffff_ffff;
export const U64_MAX = (1n << 64n) - 1n;
export const U128_MAX = (1n << 128n) - 1n;
export const BPS_DENOMINATOR = 10_000n;

/** SPL Memo v2 program used by CLMM and DLMM v2 swap instructions. */
export const MEMO_PROGRAM: Address = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

const addressDecoder = getAddressDecoder();

/** Minimum of two bigints (avoids Math.min lint on bigint ternaries). */
export function minBigInt(a: bigint, b: bigint): bigint {
  if (a < b) return a;
  return b;
}

/** Ceiling division for non-negative numerator and positive denominator; null otherwise. */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint | null {
  if (numerator < 0n || denominator <= 0n) return null;
  if (numerator === 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

/** Conservative output floor after slippage tolerance in basis points; null if invalid. */
export function applySlippageFloor(amountOut: bigint, slippageBps: bigint): bigint | null {
  if (amountOut < 0n || slippageBps < 0n || slippageBps > BPS_DENOMINATOR) return null;
  return (amountOut * (BPS_DENOMINATOR - slippageBps)) / BPS_DENOMINATOR;
}

/** Non-negative price impact in basis points against spot output (0n if spot <= 0 or favorable). */
export function computePriceImpactBps(spotOut: bigint, actualOut: bigint): bigint {
  if (spotOut <= 0n || actualOut >= spotOut) return 0n;
  return ((spotOut - actualOut) * BPS_DENOMINATOR) / spotOut;
}

/** Validates a token swap amount fits in unsigned 64-bit integer range (strictly positive if required). */
export function assertU64(value: bigint, label: string, allowZero = false): void {
  const min = allowZero ? 0n : 1n;
  if (value < min || value > U64_MAX) {
    throw new RangeError(`${label}: out of u64 range`);
  }
}

function viewOf(data: Uint8Array, offset: number, width: number): DataView | null {
  if (!Number.isInteger(offset) || offset < 0 || offset + width > data.length) return null;
  return new DataView(data.buffer, data.byteOffset + offset, width);
}

export function readU8(data: Uint8Array, offset: number): number | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= data.length) return null;
  return data[offset] ?? null;
}

export function readU16Le(data: Uint8Array, offset: number): number | null {
  const view = viewOf(data, offset, 2);
  return view === null ? null : view.getUint16(0, true);
}

export function readU32Le(data: Uint8Array, offset: number): number | null {
  const view = viewOf(data, offset, 4);
  return view === null ? null : view.getUint32(0, true);
}

export function readI32Le(data: Uint8Array, offset: number): number | null {
  const view = viewOf(data, offset, 4);
  return view === null ? null : view.getInt32(0, true);
}

export function readU64Le(data: Uint8Array, offset: number): bigint | null {
  const view = viewOf(data, offset, 8);
  return view === null ? null : view.getBigUint64(0, true);
}

export function readI64Le(data: Uint8Array, offset: number): bigint | null {
  const view = viewOf(data, offset, 8);
  return view === null ? null : view.getBigInt64(0, true);
}

export function readU128Le(data: Uint8Array, offset: number): bigint | null {
  const view = viewOf(data, offset, 16);
  if (view === null) return null;
  const lo = view.getBigUint64(0, true);
  const hi = view.getBigUint64(8, true);
  return (hi << 64n) | lo;
}

export function readAddress(data: Uint8Array, offset: number): Address | null {
  if (!Number.isInteger(offset) || offset < 0 || offset + 32 > data.length) return null;
  return addressDecoder.decode(data.subarray(offset, offset + 32));
}

export function hasDiscriminator(data: Uint8Array, expected: readonly number[]): boolean {
  if (expected.length === 0 || data.length < expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (data[i] !== expected[i]) return false;
  }
  return true;
}

export function writeU32Le(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0 || value > U32_MAX) {
    throw new RangeError("writeU32Le: value out of u32 range");
  }
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

export function writeU64Le(value: bigint): Uint8Array {
  if (value < 0n || value > U64_MAX) {
    throw new RangeError("writeU64Le: value out of u64 range");
  }
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

export function writeU128Le(value: bigint): Uint8Array {
  if (value < 0n || value > U128_MAX) {
    throw new RangeError("writeU128Le: value out of u128 range");
  }
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  view.setBigUint64(0, value & U64_MAX, true);
  view.setBigUint64(8, value >> 64n, true);
  return out;
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of parts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

export function acct(addr: Address, role: AccountRole): { address: Address; role: AccountRole } {
  return { address: addr, role };
}
