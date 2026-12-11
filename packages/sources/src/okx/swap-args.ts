/**
 * Strict forward Borsh cursor for OKX DEX Router `SwapArgs` (`proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u`,
 * on-chain Anchor IDL `8wXL8gQduvMr6pmzhJnbUqsnnegJnmnPiZVPzehLjoeT`, read 2026-12-11).
 * Walks `routes: Vec<Route>` from byte 34 so trailing fee structs are read at exact Borsh offsets
 * and unconsumed trailing bytes or unknown `Dex` variants fail closed.
 */
import { OKX_SWAP_DATA } from "./program";

const DEX_VARIANT_COUNT = 153;
const DYNAMIC_CANDIDATE_COUNT = 26;

/** Fixed byte sizes of non-unit `Dex` enum payloads after the 1-byte Borsh discriminant. */
const DEX_FIXED_PAYLOAD: Readonly<Record<number, number>> = Object.freeze({
  2: 1, // WhirlpoolV2WithSupplemental
  23: 1, // PumpfunBuy
  24: 1, // PumpfunSell
  34: 1, // PumpfunammBuy
  35: 1, // PumpfunammSell
  64: 50, // SolRfq
  65: 57, // HumidifiSwapRouterV2
  74: 2, // SugarMoneyBuy
  75: 2, // SugarMoneySell
  81: 8, // HumidifiSwap2
  82: 16, // Scorch
  100: 8, // SanctumPrefundSwapViaStake
  103: 16, // WhalestreetV2
  104: 99, // SolfiV2WithSig
  118: 8, // FluxMM
  120: 99, // BisonFiWithSig
  121: 1, // MeteoraDbcSwapWithHook
  125: 1, // Archer
  132: 40, // ZerofiWithSig
  134: 96, // HumidifiSwapRouter
  138: 1, // JupiterLendAmm
  141: 75, // GatorSwap
  150: 1, // PumpMultiHop
});

/** Byte offsets (relative to payload start) of `bool` fields inside fixed-size `Dex` variants. */
const DEX_BOOL_OFFSETS: Readonly<Record<number, readonly number[]>> = Object.freeze({
  23: [0],
  24: [0],
  34: [0],
  35: [0],
  64: [48, 49],
  141: [0, 74],
});

/** Fixed byte sizes of non-unit `DynamicCandidate` enum payloads after the 1-byte discriminant. */
const DYNAMIC_CANDIDATE_FIXED: Readonly<Record<number, number>> = Object.freeze({
  3: 8, // HumidifiSwap2
  5: 16, // Scorch
  10: 99, // BisonFiWithSig
  14: 8, // FluxMM
  15: 96, // HumidifiSwapRouter
  16: 16, // ScorchV2
  18: 40, // ZerofiWithSig
  21: 57, // HumidifiSwapRouterV2
  22: 1, // WhirlpoolV2WithSupplemental
  24: 1, // Archer
});

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

function isBoolByte(value: number | undefined): boolean {
  return value === 0 || value === 1;
}

function skipSolRfqV2(data: Uint8Array, start: number): number | null {
  // taker_side: RfqSide (u8 0..1) + rfq_id (u64) + expire_at (i64) + levels: Vec<RfqLevel (16B)>
  let o = start;
  if (o + 21 > data.length) return null;
  const side = data[o++];
  if (side !== 0 && side !== 1) return null;
  o += 16;
  const levels = readU32(data, o);
  o += 4;
  if (levels === null || levels > Math.floor((data.length - o) / 16)) return null;
  return o + levels * 16;
}

function skipMeteoraDlmmSwap2Hook(data: Uint8Array, start: number): number | null {
  // remaining_accounts_info: { slices: Vec<{ accounts_type (0..1), length u8 }> } + bin_array_count u8
  let o = start;
  const slices = readU32(data, o);
  o += 4;
  if (slices === null || slices > Math.floor((data.length - o) / 2)) return null;
  for (let i = 0; i < slices; i++) {
    const accountsType = data[o];
    if (accountsType !== 0 && accountsType !== 1) return null;
    o += 2;
  }
  return o + 1 <= data.length ? o + 1 : null;
}

function skipDynamicRouteV1(data: Uint8Array, start: number): number | null {
  // DynamicRouteSpec { candidates: Vec<DynamicCandidate>, mode: SelectionMode }
  let o = start;
  const count = readU32(data, o);
  o += 4;
  if (count === null || count > data.length - o) return null;
  for (let i = 0; i < count; i++) {
    if (o >= data.length) return null;
    const tag = data[o++];
    if (tag === undefined || tag >= DYNAMIC_CANDIDATE_COUNT) return null;
    const size = DYNAMIC_CANDIDATE_FIXED[tag] ?? 0;
    if (size > data.length - o) return null;
    o += size;
  }
  if (o >= data.length) return null;
  const mode = data[o++];
  if (mode === 0) return o;
  if (mode === 1 || mode === 2) return o + 1 <= data.length ? o + 1 : null;
  return null;
}

function skipNative(data: Uint8Array, start: number): number | null {
  // quote_data: Vec<u8>
  let o = start;
  const bytesLen = readU32(data, o);
  o += 4;
  if (bytesLen === null || bytesLen > data.length - o) return null;
  return o + bytesLen;
}

function skipDex(data: Uint8Array, start: number): number | null {
  if (start >= data.length) return null;
  const tag = data[start];
  if (tag === undefined || tag >= DEX_VARIANT_COUNT) return null;
  const payload = start + 1;
  switch (tag) {
    case 117:
      return skipSolRfqV2(data, payload);
    case 119:
      return skipMeteoraDlmmSwap2Hook(data, payload);
    case 126:
      return skipDynamicRouteV1(data, payload);
    case 133:
      return skipNative(data, payload);
    default: {
      const size = DEX_FIXED_PAYLOAD[tag] ?? 0;
      if (size > data.length - payload) return null;
      const bools = DEX_BOOL_OFFSETS[tag];
      if (bools !== undefined) {
        for (const rel of bools) {
          if (!isBoolByte(data[payload + rel])) return null;
        }
      }
      return payload + size;
    }
  }
}

/**
 * Decodes `SwapArgs` starting after the 8-byte discriminator and returns the exact byte offset
 * immediately after `SwapArgs.routes`, or `null` if truncated, malformed, or carrying an unknown
 * `Dex` variant.
 */
export function decodeOkxSwapArgsEnd(data: Uint8Array): number | null {
  if (data.length < OKX_SWAP_DATA.minLength) return null;
  const routesLen = readU32(data, OKX_SWAP_DATA.routesLen);
  let cursor = OKX_SWAP_DATA.minLength;
  // Each Route is at least 4 bytes: Dex tag (1) + weight (u16) + index (u8).
  if (routesLen === null || routesLen < 1 || routesLen > Math.floor((data.length - cursor) / 4)) {
    return null;
  }
  for (let i = 0; i < routesLen; i++) {
    const afterDex = skipDex(data, cursor);
    if (afterDex === null || afterDex + 3 > data.length) return null;
    cursor = afterDex + 3; // weight: u16 (2) + index: u8 (1)
  }
  return cursor;
}
