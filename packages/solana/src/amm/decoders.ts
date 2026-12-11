/**
 * Strict on-chain pool-state decoders for CPMM, CLMM, and DLMM Solana AMM programs.
 * Every decoder validates exact account size, discriminator, and invariant fields,
 * failing closed (`null`) on malformed or uninitialized account data.
 */
import type { Address } from "@solana/kit";
import {
  hasDiscriminator,
  readAddress,
  readI32Le,
  readU8,
  readU16Le,
  readU64Le,
  readU128Le,
} from "./types";

const RAYDIUM_CPMM_DISC = [247, 237, 227, 245, 215, 195, 222, 70] as const;
const WHIRLPOOL_DISC = [63, 149, 209, 12, 225, 128, 99, 9] as const;
const DLMM_PAIR_DISC = [33, 11, 49, 98, 181, 101, 177, 13] as const;

export const RAYDIUM_CPMM_POOL_SIZE = 637;
export const RAYDIUM_AMM_V4_POOL_SIZE = 752;
export const WHIRLPOOL_ACCOUNT_SIZE = 653;
export const DLMM_PAIR_SIZE = 904;

const CPMM_SWAP_DISABLED_BIT = 1 << 2;
const MIN_SQRT_PRICE = 4_295_048_016n;
const MAX_SQRT_PRICE = 79_226_673_515_401_279_992_447_579_055n;
const MIN_BIN_ID = -443_636;
const MAX_BIN_ID = 443_636;

export interface RaydiumCpmmPoolState {
  ammConfig: Address;
  token0Vault: Address;
  token1Vault: Address;
  token0Mint: Address;
  token1Mint: Address;
  token0Program: Address;
  token1Program: Address;
  observationKey: Address;
  swapsDisabled: boolean;
  protocolFees0: bigint;
  protocolFees1: bigint;
  fundFees0: bigint;
  fundFees1: bigint;
  openTime: bigint;
  creatorFees0: bigint;
  creatorFees1: bigint;
}

export function decodeRaydiumCpmmPool(d: Uint8Array): RaydiumCpmmPoolState | null {
  if (d.length !== RAYDIUM_CPMM_POOL_SIZE || !hasDiscriminator(d, RAYDIUM_CPMM_DISC)) return null;
  const ammConfig = readAddress(d, 8);
  const token0Vault = readAddress(d, 72);
  const token1Vault = readAddress(d, 104);
  const token0Mint = readAddress(d, 168);
  const token1Mint = readAddress(d, 200);
  const token0Program = readAddress(d, 232);
  const token1Program = readAddress(d, 264);
  const observationKey = readAddress(d, 296);
  const status = readU8(d, 329);
  const protocolFees0 = readU64Le(d, 341);
  const protocolFees1 = readU64Le(d, 349);
  const fundFees0 = readU64Le(d, 357);
  const fundFees1 = readU64Le(d, 365);
  const openTime = readU64Le(d, 373);
  const creatorFees0 = readU64Le(d, 397);
  const creatorFees1 = readU64Le(d, 405);
  if (
    !ammConfig ||
    !token0Vault ||
    !token1Vault ||
    !token0Mint ||
    !token1Mint ||
    !token0Program ||
    !token1Program ||
    !observationKey ||
    status === null ||
    protocolFees0 === null ||
    protocolFees1 === null ||
    fundFees0 === null ||
    fundFees1 === null ||
    openTime === null ||
    creatorFees0 === null ||
    creatorFees1 === null ||
    token0Mint === token1Mint
  ) {
    return null;
  }
  return {
    ammConfig,
    token0Vault,
    token1Vault,
    token0Mint,
    token1Mint,
    token0Program,
    token1Program,
    observationKey,
    swapsDisabled: (status & CPMM_SWAP_DISABLED_BIT) !== 0,
    protocolFees0,
    protocolFees1,
    fundFees0,
    fundFees1,
    openTime,
    creatorFees0,
    creatorFees1,
  };
}

export interface RaydiumAmmV4PoolState {
  status: bigint;
  nonce: bigint;
  swapFeeNumerator: bigint;
  swapFeeDenominator: bigint;
  needTakePnlCoin: bigint;
  needTakePnlPc: bigint;
  poolOpenTime: bigint;
  coinVault: Address;
  pcVault: Address;
  coinMint: Address;
  pcMint: Address;
}

export function decodeRaydiumAmmV4Pool(d: Uint8Array): RaydiumAmmV4PoolState | null {
  if (d.length !== RAYDIUM_AMM_V4_POOL_SIZE) return null;
  const status = readU64Le(d, 0);
  const nonce = readU64Le(d, 8);
  const swapFeeNumerator = readU64Le(d, 176);
  const swapFeeDenominator = readU64Le(d, 184);
  const needTakePnlCoin = readU64Le(d, 192);
  const needTakePnlPc = readU64Le(d, 200);
  const poolOpenTime = readU64Le(d, 224);
  const coinVault = readAddress(d, 336);
  const pcVault = readAddress(d, 368);
  const coinMint = readAddress(d, 400);
  const pcMint = readAddress(d, 432);
  if (
    !status ||
    nonce === null ||
    swapFeeNumerator === null ||
    !swapFeeDenominator ||
    needTakePnlCoin === null ||
    needTakePnlPc === null ||
    poolOpenTime === null ||
    !coinVault ||
    !pcVault ||
    !coinMint ||
    !pcMint ||
    coinMint === pcMint
  ) {
    return null;
  }
  return {
    status,
    nonce,
    swapFeeNumerator,
    swapFeeDenominator,
    needTakePnlCoin,
    needTakePnlPc,
    poolOpenTime,
    coinVault,
    pcVault,
    coinMint,
    pcMint,
  };
}

export interface WhirlpoolPoolState {
  config: Address;
  tickSpacing: number;
  feeRate: bigint;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  tickCurrentIndex: number;
  tokenMintA: Address;
  tokenVaultA: Address;
  tokenMintB: Address;
  tokenVaultB: Address;
}

export function decodeWhirlpoolPool(d: Uint8Array): WhirlpoolPoolState | null {
  if (d.length !== WHIRLPOOL_ACCOUNT_SIZE || !hasDiscriminator(d, WHIRLPOOL_DISC)) return null;
  const config = readAddress(d, 8);
  const tickSpacing = readU16Le(d, 41);
  const feeRate = readU16Le(d, 45);
  const liquidity = readU128Le(d, 49);
  const sqrtPriceX64 = readU128Le(d, 65);
  const tickCurrentIndex = readI32Le(d, 81);
  const tokenMintA = readAddress(d, 101);
  const tokenVaultA = readAddress(d, 133);
  const tokenMintB = readAddress(d, 181);
  const tokenVaultB = readAddress(d, 213);
  if (
    !config ||
    !tickSpacing ||
    feeRate === null ||
    liquidity === null ||
    sqrtPriceX64 === null ||
    sqrtPriceX64 < MIN_SQRT_PRICE ||
    sqrtPriceX64 > MAX_SQRT_PRICE ||
    tickCurrentIndex === null ||
    !tokenMintA ||
    !tokenVaultA ||
    !tokenMintB ||
    !tokenVaultB ||
    tokenMintA === tokenMintB
  ) {
    return null;
  }
  return {
    config,
    tickSpacing,
    feeRate: BigInt(feeRate),
    liquidity,
    sqrtPriceX64,
    tickCurrentIndex,
    tokenMintA,
    tokenVaultA,
    tokenMintB,
    tokenVaultB,
  };
}

export interface DlmmPairHeader {
  baseFactor: bigint;
  baseFeePowerFactor: bigint;
  activeId: number;
  binStep: bigint;
  disabled: boolean;
  tokenXMint: Address;
  tokenYMint: Address;
  reserveX: Address;
  reserveY: Address;
  oracle: Address;
}

export function decodeDlmmPairHeader(d: Uint8Array): DlmmPairHeader | null {
  if (d.length !== DLMM_PAIR_SIZE || !hasDiscriminator(d, DLMM_PAIR_DISC)) return null;
  const baseFactor = readU16Le(d, 8);
  const baseFeePowerFactor = readU8(d, 34);
  const activeId = readI32Le(d, 76);
  const binStep = readU16Le(d, 80);
  const status = readU8(d, 82);
  const tokenXMint = readAddress(d, 88);
  const tokenYMint = readAddress(d, 120);
  const reserveX = readAddress(d, 152);
  const reserveY = readAddress(d, 184);
  const oracle = readAddress(d, 552);
  if (
    baseFactor === null ||
    baseFeePowerFactor === null ||
    activeId === null ||
    activeId < MIN_BIN_ID ||
    activeId > MAX_BIN_ID ||
    !binStep ||
    status === null ||
    !tokenXMint ||
    !tokenYMint ||
    !reserveX ||
    !reserveY ||
    !oracle ||
    tokenXMint === tokenYMint
  ) {
    return null;
  }
  return {
    baseFactor: BigInt(baseFactor),
    baseFeePowerFactor: BigInt(baseFeePowerFactor),
    activeId,
    binStep: BigInt(binStep),
    disabled: status !== 0,
    tokenXMint,
    tokenYMint,
    reserveX,
    reserveY,
    oracle,
  };
}
