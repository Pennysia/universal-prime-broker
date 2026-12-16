/**
 * Jupiter Perps on-chain `Position` account binary decoder (official Anchor IDL, 210 bytes).
 * Decodes active leveraged positions for SOL/ETH/BTC longs & shorts without synthesizing state.
 */
import { createHash } from "node:crypto";
import type { Address } from "../types";
import {
  deriveJupiterPosition,
  JUPITER_PERPS_MARKETS,
  type JupiterPerpsMarketMeta,
  type JupiterPerpsSide,
} from "./jupiter-perps";

export const JUPITER_POSITION_MIN_BYTES = 210;

export const JUPITER_POSITION_DISC = Uint8Array.from(
  createHash("sha256").update("account:Position").digest().subarray(0, 8),
);

export interface DecodedJupiterPosition {
  readonly side: JupiterPerpsSide;
  /** Entry price in USD atomic units (6 decimals). */
  readonly priceUsdE6: bigint;
  /** Leveraged position notional in USD atomic units (6 decimals); 0 = closed. */
  readonly sizeUsdE6: bigint;
  /** Net margin collateral in USD atomic units (6 decimals). */
  readonly collateralUsdE6: bigint;
  /** Realized PnL in USD atomic units (6 decimals, signed). */
  readonly realisedPnlUsdE6: bigint;
  readonly openTimeSec: bigint;
  readonly updateTimeSec: bigint;
  readonly lockedAmount: bigint;
}

export interface JupiterPositionSlot {
  readonly market: JupiterPerpsMarketMeta;
  readonly side: JupiterPerpsSide;
  readonly address: Address;
}

function readU64LE(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

function readI64LE(data: Uint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigInt64(offset, true);
}

/**
 * Decodes a Jupiter Perps Anchor `Position` account (210 bytes):
 * `[0..8) disc | [8..136) 4 pubkeys | [136..152) open/update i64 | [152] side u8 |
 *  [153..161) price u64 | [161..169) sizeUsd u64 | [169..177) collateralUsd u64 |
 *  [177..185) realisedPnlUsd i64 | [185..201) cumInterest u128 | [201..209) lockedAmount u64 | [209] bump`
 */
export function decodeJupiterPositionAccount(data: Uint8Array): DecodedJupiterPosition | null {
  if (data.length < JUPITER_POSITION_MIN_BYTES) return null;
  for (let i = 0; i < 8; i += 1) {
    if (data[i] !== JUPITER_POSITION_DISC[i]) return null;
  }
  const sideByte = data[152];
  const side: JupiterPerpsSide | null = sideByte === 1 ? "long" : sideByte === 2 ? "short" : null;
  if (side === null) return null;

  const priceUsdE6 = readU64LE(data, 153);
  const sizeUsdE6 = readU64LE(data, 161);
  const collateralUsdE6 = readU64LE(data, 169);
  if (sizeUsdE6 <= 0n || priceUsdE6 <= 0n) return null;

  return {
    side,
    priceUsdE6,
    sizeUsdE6,
    collateralUsdE6,
    realisedPnlUsdE6: readI64LE(data, 177),
    openTimeSec: readI64LE(data, 136),
    updateTimeSec: readI64LE(data, 144),
    lockedAmount: readU64LE(data, 201),
  };
}

const SIDES: readonly JupiterPerpsSide[] = ["long", "short"];

/** Derives all 6 deterministic Jupiter Perps Position PDAs (SOL, ETH, BTC × long, short) for a wallet. */
export async function deriveAllJupiterPositions(
  owner: Address,
): Promise<readonly JupiterPositionSlot[]> {
  const pairs: { market: JupiterPerpsMarketMeta; side: JupiterPerpsSide }[] = [];
  for (const market of JUPITER_PERPS_MARKETS) {
    for (const side of SIDES) pairs.push({ market, side });
  }
  const addresses = await Promise.all(
    pairs.map(({ market, side }) => deriveJupiterPosition(owner, market, side)),
  );
  return pairs.map((p, i) => ({
    market: p.market,
    side: p.side,
    address: addresses[i] as Address,
  }));
}

/**
 * Computes a conservative USDC `jupiterMinimumOut` (6 decimals) for closing a Jupiter Perps long
 * position into USDC, accounting for closing fees and worst-case borrow accrual since `updateTimeSec`.
 * Returns `null` for shorts (already USDC collateral) or underwater/heavily-borrowed positions so a
 * distressed close is never blocked by an overly tight swap floor.
 */
export function jupiterCloseMinOut(
  pos: DecodedJupiterPosition,
  priceSlippageE6: bigint,
  nowSec: bigint,
): bigint | null {
  if (pos.side !== "long" || pos.priceUsdE6 <= 0n || priceSlippageE6 <= 0n) return null;
  const pnlE6 = (pos.sizeUsdE6 * (priceSlippageE6 - pos.priceUsdE6)) / pos.priceUsdE6;
  const closeFeeE6 = pos.sizeUsdE6 / 500n;
  const elapsedSec = nowSec > pos.updateTimeSec ? nowSec - pos.updateTimeSec : 0n;
  const ageHours = elapsedSec / 3_600n + 1n;
  const worstBorrowE6 = (pos.sizeUsdE6 * ageHours) / 5_000n;
  const netE6 = pos.collateralUsdE6 + pnlE6 - closeFeeE6 - worstBorrowE6;
  const minOut = (netE6 * 95n) / 100n;
  return minOut > 0n ? minOut : null;
}
