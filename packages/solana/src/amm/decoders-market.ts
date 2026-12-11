/**
 * Strict on-chain state decoders for StableSwap (Saber), CLOB (Manifest),
 * and LaunchLab bonding-curve pools. Fails closed (`null`) on bad bytes.
 */
import type { Address } from "@solana/kit";
import { hasDiscriminator, readAddress, readI64Le, readU8, readU64Le } from "./types";

const LAUNCHLAB_DISC = [247, 237, 227, 245, 215, 195, 222, 70] as const;

export const SABER_POOL_SIZE = 395;
export const MANIFEST_HEADER_SIZE = 256;
export const LAUNCHLAB_POOL_SIZE = 429;
export const MANIFEST_MARKET_DISCRIMINANT = 4_859_840_929_024_028_656n;

export interface SaberPoolState {
  isInitialized: boolean;
  isPaused: boolean;
  nonce: number;
  initialAmp: bigint;
  targetAmp: bigint;
  startRampTs: bigint;
  stopRampTs: bigint;
  reservesA: Address;
  reservesB: Address;
  mintA: Address;
  mintB: Address;
  adminFeesA: Address;
  adminFeesB: Address;
  tradeFeeNumerator: bigint;
  tradeFeeDenominator: bigint;
}

export function decodeSaberPool(d: Uint8Array): SaberPoolState | null {
  if (d.length !== SABER_POOL_SIZE) return null;
  const init = readU8(d, 0);
  const paused = readU8(d, 1);
  const nonce = readU8(d, 2);
  if ((init !== 0 && init !== 1) || (paused !== 0 && paused !== 1) || nonce === null) return null;
  const initialAmp = readU64Le(d, 3);
  const targetAmp = readU64Le(d, 11);
  const startRampTs = readI64Le(d, 19);
  const stopRampTs = readI64Le(d, 27);
  const reservesA = readAddress(d, 107);
  const reservesB = readAddress(d, 139);
  const mintA = readAddress(d, 203);
  const mintB = readAddress(d, 235);
  const adminFeesA = readAddress(d, 267);
  const adminFeesB = readAddress(d, 299);
  const tradeFeeNumerator = readU64Le(d, 363);
  const tradeFeeDenominator = readU64Le(d, 371);
  if (
    initialAmp === null ||
    targetAmp === null ||
    startRampTs === null ||
    stopRampTs === null ||
    !reservesA ||
    !reservesB ||
    !mintA ||
    !mintB ||
    !adminFeesA ||
    !adminFeesB ||
    tradeFeeNumerator === null ||
    !tradeFeeDenominator ||
    mintA === mintB
  ) {
    return null;
  }
  return {
    isInitialized: init === 1,
    isPaused: paused === 1,
    nonce,
    initialAmp,
    targetAmp,
    startRampTs,
    stopRampTs,
    reservesA,
    reservesB,
    mintA,
    mintB,
    adminFeesA,
    adminFeesB,
    tradeFeeNumerator,
    tradeFeeDenominator,
  };
}

export interface ManifestMarketHeader {
  baseDecimals: number;
  quoteDecimals: number;
  baseMint: Address;
  quoteMint: Address;
  baseVault: Address;
  quoteVault: Address;
  quoteVolume: bigint;
}

export function decodeManifestHeader(d: Uint8Array): ManifestMarketHeader | null {
  if (d.length < MANIFEST_HEADER_SIZE) return null;
  if (readU64Le(d, 0) !== MANIFEST_MARKET_DISCRIMINANT) return null;
  const baseDecimals = readU8(d, 9);
  const quoteDecimals = readU8(d, 10);
  const baseMint = readAddress(d, 16);
  const quoteMint = readAddress(d, 48);
  const baseVault = readAddress(d, 80);
  const quoteVault = readAddress(d, 112);
  const quoteVolume = readU64Le(d, 184);
  if (
    baseDecimals === null ||
    quoteDecimals === null ||
    !baseMint ||
    !quoteMint ||
    !baseVault ||
    !quoteVault ||
    quoteVolume === null ||
    baseMint === quoteMint
  ) {
    return null;
  }
  return { baseDecimals, quoteDecimals, baseMint, quoteMint, baseVault, quoteVault, quoteVolume };
}

export interface LaunchLabPoolState {
  status: number;
  baseDecimals: number;
  quoteDecimals: number;
  virtualBase: bigint;
  virtualQuote: bigint;
  realBase: bigint;
  realQuote: bigint;
  globalConfig: Address;
  platformConfig: Address;
  baseMint: Address;
  quoteMint: Address;
  baseVault: Address;
  quoteVault: Address;
  creator: Address;
}

export function decodeLaunchLabPool(d: Uint8Array): LaunchLabPoolState | null {
  if (d.length !== LAUNCHLAB_POOL_SIZE || !hasDiscriminator(d, LAUNCHLAB_DISC)) return null;
  const status = readU8(d, 17);
  const baseDecimals = readU8(d, 18);
  const quoteDecimals = readU8(d, 19);
  const virtualBase = readU64Le(d, 37);
  const virtualQuote = readU64Le(d, 45);
  const realBase = readU64Le(d, 53);
  const realQuote = readU64Le(d, 61);
  const globalConfig = readAddress(d, 109);
  const platformConfig = readAddress(d, 141);
  const baseMint = readAddress(d, 173);
  const quoteMint = readAddress(d, 205);
  const baseVault = readAddress(d, 237);
  const quoteVault = readAddress(d, 269);
  const creator = readAddress(d, 301);
  if (
    status === null ||
    baseDecimals === null ||
    quoteDecimals === null ||
    virtualBase === null ||
    virtualQuote === null ||
    realBase === null ||
    realQuote === null ||
    !globalConfig ||
    !platformConfig ||
    !baseMint ||
    !quoteMint ||
    !baseVault ||
    !quoteVault ||
    !creator ||
    baseMint === quoteMint
  ) {
    return null;
  }
  return {
    status,
    baseDecimals,
    quoteDecimals,
    virtualBase,
    virtualQuote,
    realBase,
    realQuote,
    globalConfig,
    platformConfig,
    baseMint,
    quoteMint,
    baseVault,
    quoteVault,
    creator,
  };
}
