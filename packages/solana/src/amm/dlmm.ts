/**
 * Discrete-liquidity bin AMM exact bigint math (`binPriceQ64`, `quoteDlmmBins`),
 * swap instruction builders, and SwapProgramRule allowlists for:
 * - Meteora DLMM (LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo)
 * - Meteora DBC (dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN)
 */
import { type Address, address } from "@solana/kit";
import type { Ix, SwapProgramRule } from "../types";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  BPS_DENOMINATOR,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  MEMO_PROGRAM,
  U64_MAX,
  U128_MAX,
  writeU32Le,
  writeU64Le,
} from "./types";

export const METEORA_DLMM_PROGRAM: Address = address("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
export const METEORA_DBC_PROGRAM: Address = address("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
export const DBC_POOL_AUTHORITY: Address = address("FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM");

const DLMM_SWAP2_DISC = Uint8Array.from([65, 75, 63, 76, 235, 91, 91, 136]);
const DBC_SWAP_DISC = Uint8Array.from([248, 198, 158, 145, 225, 117, 135, 200]);

export const DLMM_FEE_PRECISION = 1_000_000_000n;
export const DLMM_MAX_FEE_RATE = 100_000_000n;
export const DLMM_MIN_BIN_ID = -443_636;
export const DLMM_MAX_BIN_ID = 443_636;

const Q64_SCALE = 64n;
const Q64_ONE = 1n << Q64_SCALE;

/**
 * Exact Q64.64 bin price `(1 + binStep / 10_000)^binId` via binary exponentiation.
 * Returns null when `binId` or `binStep` is out of bounds or overflows U128.
 */
export function binPriceQ64(binId: number, binStep: bigint): bigint | null {
  if (!Number.isInteger(binId) || binId < DLMM_MIN_BIN_ID || binId > DLMM_MAX_BIN_ID) return null;
  if (binStep <= 0n || binStep > BPS_DENOMINATOR) return null;
  if (binId === 0) return Q64_ONE;
  const base = Q64_ONE + (binStep << Q64_SCALE) / BPS_DENOMINATOR;
  let invert = binId < 0;
  const exp = Math.abs(binId);
  if (exp >= 0x80000) return null;
  let squared = base;
  let result = Q64_ONE;
  if (squared >= result) {
    squared = U128_MAX / squared;
    invert = !invert;
  }
  for (let bit = 0; bit < 19; bit++) {
    if (bit > 0) {
      squared = (squared * squared) >> Q64_SCALE;
      if (squared > U128_MAX) return null;
    }
    if ((exp & (1 << bit)) !== 0) {
      result = (result * squared) >> Q64_SCALE;
      if (result > U128_MAX) return null;
    }
  }
  if (result === 0n) return null;
  return invert ? U128_MAX / result : result;
}

export interface DlmmBinLiquidity {
  binId: number;
  amountX: bigint;
  amountY: bigint;
}

export interface DlmmQuoteParams {
  amountIn: bigint;
  binStep: bigint;
  /** Fee rate in 1e9 precision (e.g. 2_500_000n = 25 bps); must be <= DLMM_MAX_FEE_RATE. */
  feeRate: bigint;
  /** True when swapping X -> Y (consumes Y in bins); false for Y -> X (consumes X). */
  swapForY: boolean;
  /** Ordered bins along the swap path (active bin first). */
  bins: readonly DlmmBinLiquidity[];
  slippageBps: bigint;
  paused?: boolean;
}

export interface DlmmQuoteResult extends AmmQuoteResult {
  binsCrossed: number;
}

/**
 * Exact bigint swap across ordered DLMM bins. Fees round up against trader, output floors
 * down, and swaps fail closed if paused, empty, overflowing, or lacking full liquidity.
 */
export function quoteDlmmBins(p: DlmmQuoteParams): DlmmQuoteResult | null {
  if (p.paused) return null;
  if (p.amountIn <= 0n || p.amountIn > U64_MAX) return null;
  if (p.feeRate < 0n || p.feeRate > DLMM_MAX_FEE_RATE) return null;
  if (p.binStep <= 0n || p.binStep > BPS_DENOMINATOR || p.bins.length === 0) return null;

  let remainingIn = p.amountIn;
  let totalOut = 0n;
  let totalFee = 0n;
  let binsCrossed = 0;
  let firstPrice: bigint | null = null;

  for (const bin of p.bins) {
    if (remainingIn === 0n) break;
    if (bin.amountX < 0n || bin.amountY < 0n) return null;
    const availableOut = p.swapForY ? bin.amountY : bin.amountX;
    if (availableOut === 0n) continue;

    const price = binPriceQ64(bin.binId, p.binStep);
    if (price === null || price <= 0n) return null;
    if (firstPrice === null) firstPrice = price;

    const maxNetIn = p.swapForY
      ? ceilDiv(availableOut << Q64_SCALE, price)
      : ceilDiv(availableOut * price, Q64_ONE);
    if (maxNetIn === null) return null;

    const feeForRemaining = ceilDiv(remainingIn * p.feeRate, DLMM_FEE_PRECISION);
    if (feeForRemaining === null || feeForRemaining >= remainingIn) return null;
    const netRemaining = remainingIn - feeForRemaining;

    if (netRemaining >= maxNetIn) {
      const binFee = ceilDiv(maxNetIn * p.feeRate, DLMM_FEE_PRECISION - p.feeRate);
      if (binFee === null) return null;
      const consumed = maxNetIn + binFee;
      if (consumed > remainingIn) {
        const partialOut = p.swapForY
          ? (netRemaining * price) >> Q64_SCALE
          : (netRemaining << Q64_SCALE) / price;
        totalOut += partialOut;
        totalFee += feeForRemaining;
        remainingIn = 0n;
      } else {
        totalOut += availableOut;
        totalFee += binFee;
        remainingIn -= consumed;
      }
    } else {
      const partialOut = p.swapForY
        ? (netRemaining * price) >> Q64_SCALE
        : (netRemaining << Q64_SCALE) / price;
      totalOut += partialOut;
      totalFee += feeForRemaining;
      remainingIn = 0n;
    }
    binsCrossed += 1;
    if (totalOut > U64_MAX) return null;
  }

  if (remainingIn > 0n || totalOut <= 0n || firstPrice === null) return null;
  const minOut = applySlippageFloor(totalOut, p.slippageBps);
  if (minOut === null) return null;
  const spotOut = p.swapForY
    ? (p.amountIn * firstPrice) >> Q64_SCALE
    : (p.amountIn << Q64_SCALE) / firstPrice;

  return {
    amountOut: totalOut,
    feeAmount: totalFee,
    minOut,
    priceImpactBps: computePriceImpactBps(spotOut, totalOut),
    binsCrossed,
  };
}

export interface MeteoraDlmmSwapArgs {
  lbPair: Address;
  bitmapExtension: Address | null;
  reserveX: Address;
  reserveY: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  tokenXMint: Address;
  tokenYMint: Address;
  oracle: Address;
  user: Address;
  tokenXProgram: Address;
  tokenYProgram: Address;
  eventAuthority: Address;
  binArrays: readonly Address[];
  amountIn: bigint;
  minOut: bigint;
}

export function buildMeteoraDlmmSwapIx(p: MeteoraDlmmSwapArgs): Ix {
  assertU64(p.amountIn, "meteora-dlmm amountIn");
  assertU64(p.minOut, "meteora-dlmm minOut", true);
  return {
    programAddress: METEORA_DLMM_PROGRAM,
    accounts: [
      acct(p.lbPair, "w"),
      p.bitmapExtension !== null ? acct(p.bitmapExtension, "w") : acct(METEORA_DLMM_PROGRAM, "r"),
      acct(p.reserveX, "w"),
      acct(p.reserveY, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.tokenXMint, "r"),
      acct(p.tokenYMint, "r"),
      acct(p.oracle, "w"),
      acct(METEORA_DLMM_PROGRAM, "r"),
      acct(p.user, "rs"),
      acct(p.tokenXProgram, "r"),
      acct(p.tokenYProgram, "r"),
      acct(MEMO_PROGRAM, "r"),
      acct(p.eventAuthority, "r"),
      acct(METEORA_DLMM_PROGRAM, "r"),
      ...p.binArrays.map((ba) => acct(ba, "w")),
    ],
    data: concatBytes(DLMM_SWAP2_DISC, writeU64Le(p.amountIn), writeU64Le(p.minOut), writeU32Le(0)),
  };
}

export interface MeteoraDbcSwapArgs {
  config: Address;
  pool: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  baseVault: Address;
  quoteVault: Address;
  baseMint: Address;
  quoteMint: Address;
  user: Address;
  baseTokenProgram: Address;
  quoteTokenProgram: Address;
  eventAuthority: Address;
  amountIn: bigint;
  minOut: bigint;
}

export function buildMeteoraDbcSwapIx(p: MeteoraDbcSwapArgs): Ix {
  assertU64(p.amountIn, "meteora-dbc amountIn");
  assertU64(p.minOut, "meteora-dbc minOut", true);
  return {
    programAddress: METEORA_DBC_PROGRAM,
    accounts: [
      acct(DBC_POOL_AUTHORITY, "r"),
      acct(p.config, "r"),
      acct(p.pool, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.baseVault, "w"),
      acct(p.quoteVault, "w"),
      acct(p.baseMint, "r"),
      acct(p.quoteMint, "r"),
      acct(p.user, "rs"),
      acct(p.baseTokenProgram, "r"),
      acct(p.quoteTokenProgram, "r"),
      acct(METEORA_DBC_PROGRAM, "r"),
      acct(p.eventAuthority, "r"),
      acct(METEORA_DBC_PROGRAM, "r"),
    ],
    data: concatBytes(DBC_SWAP_DISC, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export const DLMM_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: METEORA_DLMM_PROGRAM,
    label: "Meteora DLMM",
    discriminators: [
      {
        bytes: DLMM_SWAP2_DISC,
        name: "swap2",
        source: "https://github.com/MeteoraAg/dlmm-sdk (2026-12-11)",
      },
    ],
  },
  {
    program: METEORA_DBC_PROGRAM,
    label: "Meteora DBC",
    discriminators: [
      {
        bytes: DBC_SWAP_DISC,
        name: "swap",
        source: "https://github.com/MeteoraAg/dynamic-bonding-curve (2026-12-11)",
      },
    ],
  },
];
