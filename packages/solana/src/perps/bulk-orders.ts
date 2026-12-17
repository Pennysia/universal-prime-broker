/**
 * Bulk.trade Limit & Cancel off-chain action encoders (`bulk-keychain` canonical wincode layout).
 *
 * Verified against `Bulk-trade/bulk-keychain` (`crates/bulk-keychain/src/{sdk_compat,types}.rs`)
 * on 2026-12-17:
 * - `TxAction::LimitOrder` discriminant = 1 (`Legacy` layout: no prefix, 7 fields:
 *   `c, b, px(1e8), sz(1e8), tif(u32: GTC=0, IOC=1, ALO=2), r, i` + `nonce`, `account`, `domain`)
 * - `TxAction::Cancel` discriminant = 3 (`c, oid(32-byte hash)` + `nonce`, `account`, `domain`)
 */
import { parseDecimal } from "@upb/core/decimal";
import { base58Decode, base58Encode } from "@upb/core/model/base58";
import { u64le } from "../tx/builders";
import type { Address } from "../types";
import {
  BULK_DOMAIN_MAINNET,
  type BulkPreparedMarketOrder,
  type BulkSignatureDomain,
} from "./bulk";

const ACTION_DISC_LIMIT_ORDER = 1;
const ACTION_DISC_CANCEL_ORDER = 3;

export type BulkTimeInForce = "GTC" | "IOC" | "ALO";

const TIF_DISC: Record<BulkTimeInForce, number> = {
  GTC: 0,
  IOC: 1,
  ALO: 2,
};

export interface BulkLimitOrderInput {
  readonly symbol: string;
  readonly isBuy: boolean;
  readonly price: string;
  readonly size: string;
  readonly tif: BulkTimeInForce;
  readonly reduceOnly: boolean;
  readonly isolated?: boolean;
  readonly nonce: bigint;
  readonly account: Address;
  readonly domain?: BulkSignatureDomain;
}

export interface BulkCancelOrderInput {
  readonly symbol: string;
  /** 32-byte Bulk order hash encoded as Base58 (or 64-char hex). */
  readonly oid: string;
  readonly nonce: bigint;
  readonly account: Address;
  readonly domain?: BulkSignatureDomain;
}

function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

function concatBytes(parts: readonly (Uint8Array | readonly number[])[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function scaleE8(raw: string): bigint | null {
  const parsed = parseDecimal(raw.trim(), 8, "truncate");
  if (!parsed.ok || parsed.value <= 0n || parsed.value > 0xffff_ffff_ffff_ffffn) return null;
  return parsed.value;
}

function decodeHash32(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return new Uint8Array(Buffer.from(trimmed, "hex"));
  }
  const b58 = base58Decode(trimmed);
  return b58 !== null && b58.length === 32 ? b58 : null;
}

/** Encodes a Bulk `TxAction::LimitOrder` (`l`) into canonical Legacy wincode bytes + Base58 wallet payload. */
export function buildBulkLimitOrder(input: BulkLimitOrderInput): BulkPreparedMarketOrder | null {
  const sym = input.symbol.trim();
  if (sym.length === 0 || sym.length > 32) return null;
  if (input.nonce <= 0n || input.nonce > 0xffff_ffff_ffff_ffffn) return null;

  const accountBytes = base58Decode(input.account);
  if (accountBytes === null || accountBytes.length !== 32) return null;

  const pxUnits = scaleE8(input.price);
  const szUnits = scaleE8(input.size);
  if (pxUnits === null || szUnits === null) return null;

  const tifDisc = TIF_DISC[input.tif];
  const isolated = input.isolated ?? false;
  const domain = input.domain ?? BULK_DOMAIN_MAINNET;
  const symBytes = Buffer.from(sym, "utf8");

  const rawBytes = concatBytes([
    u64le(1n), // actions vec length = 1
    u32le(ACTION_DISC_LIMIT_ORDER),
    u64le(BigInt(symBytes.length)),
    symBytes,
    new Uint8Array([input.isBuy ? 1 : 0]),
    u64le(pxUnits),
    u64le(szUnits),
    u32le(tifDisc),
    new Uint8Array([input.reduceOnly ? 1 : 0]),
    new Uint8Array([isolated ? 1 : 0]),
    u64le(input.nonce),
    accountBytes,
    new Uint8Array([domain]),
  ]);

  const base58SigningBytes = new Uint8Array(Buffer.from(base58Encode(rawBytes), "utf8"));
  return {
    rawBytes,
    base58SigningBytes,
    wireAction: {
      l: {
        c: sym,
        b: input.isBuy,
        px: input.price.trim(),
        sz: input.size.trim(),
        tif: input.tif,
        r: input.reduceOnly,
        i: isolated,
      },
    },
    nonceStr: input.nonce.toString(),
  };
}

/** Encodes a Bulk `TxAction::Cancel` (`cx`) into canonical Legacy wincode bytes + Base58 wallet payload. */
export function buildBulkCancelOrder(input: BulkCancelOrderInput): BulkPreparedMarketOrder | null {
  const sym = input.symbol.trim();
  if (sym.length === 0 || sym.length > 32) return null;
  if (input.nonce <= 0n || input.nonce > 0xffff_ffff_ffff_ffffn) return null;

  const accountBytes = base58Decode(input.account);
  const oidBytes = decodeHash32(input.oid);
  if (accountBytes === null || accountBytes.length !== 32 || oidBytes === null) return null;

  const domain = input.domain ?? BULK_DOMAIN_MAINNET;
  const symBytes = Buffer.from(sym, "utf8");

  const rawBytes = concatBytes([
    u64le(1n),
    u32le(ACTION_DISC_CANCEL_ORDER),
    u64le(BigInt(symBytes.length)),
    symBytes,
    oidBytes,
    u64le(input.nonce),
    accountBytes,
    new Uint8Array([domain]),
  ]);

  const base58SigningBytes = new Uint8Array(Buffer.from(base58Encode(rawBytes), "utf8"));
  return {
    rawBytes,
    base58SigningBytes,
    wireAction: {
      cx: {
        c: sym,
        oid: base58Encode(oidBytes),
      },
    },
    nonceStr: input.nonce.toString(),
  };
}
