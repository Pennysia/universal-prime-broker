/**
 * Strict on-chain pool-state decoders for allowlisted Solana venues not covered in `decoders.ts`:
 * - PumpSwap (`Pool`, Anchor account)
 * - Meteora DAMM v2 (`Pool`, zero-copy account)
 * - Meteora DBC (`VirtualPool`, zero-copy account)
 *
 * Every decoder validates discriminator, exact/minimum size, and invariants, failing closed (`null`).
 */
import type { Address } from "@solana/kit";
import { MAX_SQRT_PRICE_X64, MIN_SQRT_PRICE_X64 } from "./clmm";
import { hasDiscriminator, readAddress, readU8, readU64Le, readU128Le } from "./types";

const POOL_ACCOUNT_DISC = [241, 154, 109, 4, 17, 177, 109, 188] as const;
const DBC_VIRTUAL_POOL_DISC = [213, 224, 5, 209, 98, 69, 119, 92] as const;

export const PUMPSWAP_POOL_MIN_SIZE = 243;
export const METEORA_DAMM_V2_POOL_SIZE = 1112;
export const METEORA_DBC_POOL_SIZE = 424;

export interface PumpSwapPoolState {
  baseMint: Address;
  quoteMint: Address;
  poolBaseTokenAccount: Address;
  poolQuoteTokenAccount: Address;
  lpSupply: bigint;
  coinCreator: Address;
}

/**
 * Decodes PumpSwap `Pool` Anchor account (verified against `pump-fun/pump-public-docs` `idl/pump_amm.json`).
 * Fails closed (`null`) on bad discriminator, truncated buffer, or identical base/quote mints.
 */
export function decodePumpSwapPool(d: Uint8Array): PumpSwapPoolState | null {
  if (d.length < PUMPSWAP_POOL_MIN_SIZE || !hasDiscriminator(d, POOL_ACCOUNT_DISC)) return null;
  const baseMint = readAddress(d, 43);
  const quoteMint = readAddress(d, 75);
  const poolBaseTokenAccount = readAddress(d, 139);
  const poolQuoteTokenAccount = readAddress(d, 171);
  const lpSupply = readU64Le(d, 203);
  const coinCreator = readAddress(d, 211);
  if (
    !baseMint ||
    !quoteMint ||
    !poolBaseTokenAccount ||
    !poolQuoteTokenAccount ||
    lpSupply === null ||
    !coinCreator ||
    baseMint === quoteMint
  ) {
    return null;
  }
  return {
    baseMint,
    quoteMint,
    poolBaseTokenAccount,
    poolQuoteTokenAccount,
    lpSupply,
    coinCreator,
  };
}

export interface MeteoraDammV2PoolState {
  tokenAMint: Address;
  tokenBMint: Address;
  tokenAVault: Address;
  tokenBVault: Address;
  liquidity: bigint;
  sqrtPrice: bigint;
  poolStatus: number;
  disabled: boolean;
}

/**
 * Decodes Meteora DAMM v2 `Pool` zero-copy account (`INIT_SPACE = 1104`, total 1112 bytes;
 * verified against `MeteoraAg/damm-v2` `programs/cp-amm/src/state/pool.rs`).
 * Fails closed (`null`) on bad discriminator, size mismatch, invalid status, or out-of-range price.
 */
export function decodeMeteoraDammV2Pool(d: Uint8Array): MeteoraDammV2PoolState | null {
  if (d.length !== METEORA_DAMM_V2_POOL_SIZE || !hasDiscriminator(d, POOL_ACCOUNT_DISC)) {
    return null;
  }
  const tokenAMint = readAddress(d, 168);
  const tokenBMint = readAddress(d, 200);
  const tokenAVault = readAddress(d, 232);
  const tokenBVault = readAddress(d, 264);
  const liquidity = readU128Le(d, 360);
  const sqrtPrice = readU128Le(d, 456);
  const poolStatus = readU8(d, 481);
  if (
    !tokenAMint ||
    !tokenBMint ||
    !tokenAVault ||
    !tokenBVault ||
    liquidity === null ||
    sqrtPrice === null ||
    sqrtPrice < MIN_SQRT_PRICE_X64 ||
    sqrtPrice > MAX_SQRT_PRICE_X64 ||
    poolStatus === null ||
    (poolStatus !== 0 && poolStatus !== 1) ||
    tokenAMint === tokenBMint
  ) {
    return null;
  }
  return {
    tokenAMint,
    tokenBMint,
    tokenAVault,
    tokenBVault,
    liquidity,
    sqrtPrice,
    poolStatus,
    disabled: poolStatus !== 0,
  };
}

export interface MeteoraDbcPoolState {
  config: Address;
  baseMint: Address;
  baseVault: Address;
  quoteVault: Address;
  baseReserve: bigint;
  quoteReserve: bigint;
  sqrtPrice: bigint;
  isMigrated: boolean;
}

/**
 * Decodes Meteora DBC `VirtualPool` zero-copy account (`INIT_SPACE = 416`, total 424 bytes;
 * verified against `MeteoraAg/dynamic-bonding-curve` `state/virtual_pool.rs`).
 * Fails closed (`null`) on bad discriminator, size mismatch, invalid migration flag, or zero price.
 */
export function decodeMeteoraDbcPool(d: Uint8Array): MeteoraDbcPoolState | null {
  if (d.length !== METEORA_DBC_POOL_SIZE || !hasDiscriminator(d, DBC_VIRTUAL_POOL_DISC)) {
    return null;
  }
  const config = readAddress(d, 72);
  const baseMint = readAddress(d, 136);
  const baseVault = readAddress(d, 168);
  const quoteVault = readAddress(d, 200);
  const baseReserve = readU64Le(d, 232);
  const quoteReserve = readU64Le(d, 240);
  const sqrtPrice = readU128Le(d, 280);
  const migratedFlag = readU8(d, 305);
  if (
    !config ||
    !baseMint ||
    !baseVault ||
    !quoteVault ||
    baseReserve === null ||
    quoteReserve === null ||
    sqrtPrice === null ||
    sqrtPrice <= 0n ||
    migratedFlag === null ||
    (migratedFlag !== 0 && migratedFlag !== 1)
  ) {
    return null;
  }
  return {
    config,
    baseMint,
    baseVault,
    quoteVault,
    baseReserve,
    quoteReserve,
    sqrtPrice,
    isMigrated: migratedFlag === 1,
  };
}
