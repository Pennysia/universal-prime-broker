/**
 * Concentrated-liquidity AMM (Q64.64 sqrtPriceX64) exact bigint single-step math,
 * swap instruction builders, and SwapProgramRule allowlists for:
 * - Orca Whirlpool (whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc)
 * - Raydium CLMM (CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK)
 */
import { type Address, address } from "@solana/kit";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, SwapProgramRule } from "../types";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  MEMO_PROGRAM,
  U64_MAX,
  writeU64Le,
  writeU128Le,
} from "./types";

export const ORCA_WHIRLPOOL_PROGRAM: Address = address(
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
);
export const RAYDIUM_CLMM_PROGRAM: Address = address(
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
);

const SWAP_V2_DISC = Uint8Array.from([43, 4, 237, 11, 26, 201, 30, 98]);

export const CLMM_FEE_DENOMINATOR = 1_000_000n;
export const MIN_SQRT_PRICE_X64 = 4_295_048_016n;
export const MAX_SQRT_PRICE_X64 = 79_226_673_515_401_279_992_447_579_055n;
const U256_LIMIT = 1n << 256n;

const inPriceBounds = (p: bigint) => p >= MIN_SQRT_PRICE_X64 && p <= MAX_SQRT_PRICE_X64;

/** Token A delta between two Q64.64 sqrt prices: L * |p1 - p0| * 2^64 / (pLo * pHi). */
export function deltaAmountA(
  sqrtPriceA: bigint,
  sqrtPriceB: bigint,
  liquidity: bigint,
  roundUp: boolean,
): bigint | null {
  if (liquidity < 0n || sqrtPriceA <= 0n || sqrtPriceB <= 0n) return null;
  const [lo, hi] = sqrtPriceA < sqrtPriceB ? [sqrtPriceA, sqrtPriceB] : [sqrtPriceB, sqrtPriceA];
  const numerator = (liquidity * (hi - lo)) << 64n;
  if (numerator >= U256_LIMIT) return null;
  const denominator = lo * hi;
  if (denominator <= 0n) return null;
  return roundUp ? ceilDiv(numerator, denominator) : numerator / denominator;
}

/** Token B delta between two Q64.64 sqrt prices: L * |p1 - p0| / 2^64. */
export function deltaAmountB(
  sqrtPriceA: bigint,
  sqrtPriceB: bigint,
  liquidity: bigint,
  roundUp: boolean,
): bigint | null {
  if (liquidity < 0n || sqrtPriceA <= 0n || sqrtPriceB <= 0n) return null;
  const diff = sqrtPriceA < sqrtPriceB ? sqrtPriceB - sqrtPriceA : sqrtPriceA - sqrtPriceB;
  const product = liquidity * diff;
  if (product >= U256_LIMIT) return null;
  const quotient = product >> 64n;
  return roundUp && (product & U64_MAX) !== 0n ? quotient + 1n : quotient;
}

/**
 * Next Q64.64 sqrtPrice after applying `amountIn` of the input token at constant liquidity.
 * Token A -> B moves price down (rounded up); B -> A moves price up (rounded down).
 */
export function sqrtPriceToNext(
  sqrtPriceX64: bigint,
  liquidity: bigint,
  amountIn: bigint,
  aToB: boolean,
): bigint | null {
  if (!inPriceBounds(sqrtPriceX64) || liquidity <= 0n || amountIn < 0n) return null;
  if (amountIn === 0n) return sqrtPriceX64;
  let next: bigint;
  if (aToB) {
    const numerator = (liquidity * sqrtPriceX64) << 64n;
    const denominator = (liquidity << 64n) + sqrtPriceX64 * amountIn;
    if (numerator >= U256_LIMIT || denominator >= U256_LIMIT || denominator <= 0n) return null;
    const ceiled = ceilDiv(numerator, denominator);
    if (ceiled === null) return null;
    next = ceiled;
  } else {
    next = sqrtPriceX64 + (amountIn << 64n) / liquidity;
  }
  return next < MIN_SQRT_PRICE_X64 || next > MAX_SQRT_PRICE_X64 ? null : next;
}

export interface ClmmStepParams {
  amountIn: bigint;
  sqrtPriceX64: bigint;
  sqrtPriceTargetX64: bigint;
  liquidity: bigint;
  feeRate: bigint;
  aToB: boolean;
  slippageBps: bigint;
  paused?: boolean;
}

export interface ClmmStepQuote extends AmmQuoteResult {
  nextSqrtPriceX64: bigint;
  amountConsumed: bigint;
  reachedTarget: boolean;
}

/**
 * Exact bigint single-tick-range CLMM swap step: deducts fee conservatively before price
 * movement, rounds required input up and output down, and fails closed on invalid state.
 */
export function quoteClmmSingleStep(p: ClmmStepParams): ClmmStepQuote | null {
  if (p.paused || p.amountIn <= 0n || p.amountIn > U64_MAX || p.liquidity <= 0n) return null;
  if (p.feeRate < 0n || p.feeRate >= CLMM_FEE_DENOMINATOR) return null;
  if (!inPriceBounds(p.sqrtPriceX64) || !inPriceBounds(p.sqrtPriceTargetX64)) return null;
  if (p.aToB ? p.sqrtPriceTargetX64 >= p.sqrtPriceX64 : p.sqrtPriceTargetX64 <= p.sqrtPriceX64) {
    return null;
  }

  const usableIn = (p.amountIn * (CLMM_FEE_DENOMINATOR - p.feeRate)) / CLMM_FEE_DENOMINATOR;
  if (usableIn <= 0n) return null;

  const inputFor = (target: bigint) =>
    p.aToB
      ? deltaAmountA(p.sqrtPriceX64, target, p.liquidity, true)
      : deltaAmountB(p.sqrtPriceX64, target, p.liquidity, true);

  const toTarget = inputFor(p.sqrtPriceTargetX64);
  const reachedTarget = toTarget !== null && toTarget <= U64_MAX && toTarget <= usableIn;
  const nextSqrtPriceX64 = reachedTarget
    ? p.sqrtPriceTargetX64
    : sqrtPriceToNext(p.sqrtPriceX64, p.liquidity, usableIn, p.aToB);
  if (nextSqrtPriceX64 === null) return null;
  const netIn = reachedTarget ? toTarget : inputFor(nextSqrtPriceX64);
  const amountOut = p.aToB
    ? deltaAmountB(p.sqrtPriceX64, nextSqrtPriceX64, p.liquidity, false)
    : deltaAmountA(p.sqrtPriceX64, nextSqrtPriceX64, p.liquidity, false);
  if (
    !netIn ||
    !amountOut ||
    netIn <= 0n ||
    netIn > U64_MAX ||
    amountOut <= 0n ||
    amountOut > U64_MAX
  ) {
    return null;
  }

  const feeAmount = reachedTarget
    ? ceilDiv(netIn * p.feeRate, CLMM_FEE_DENOMINATOR - p.feeRate)
    : p.amountIn - netIn;
  if (feeAmount === null || feeAmount < 0n || netIn + feeAmount > p.amountIn) return null;
  const amountConsumed = netIn + feeAmount;

  const minOut = applySlippageFloor(amountOut, p.slippageBps);
  if (minOut === null) return null;
  const priceX128 = p.sqrtPriceX64 * p.sqrtPriceX64;
  const spotOut = p.aToB
    ? (amountConsumed * priceX128) >> 128n
    : (amountConsumed << 128n) / priceX128;

  return {
    amountOut,
    feeAmount,
    minOut,
    priceImpactBps: computePriceImpactBps(spotOut, amountOut),
    nextSqrtPriceX64,
    amountConsumed,
    reachedTarget,
  };
}

export function buildOrcaWhirlpoolSwapIx(p: {
  tokenProgramA: Address;
  tokenProgramB: Address;
  user: Address;
  pool: Address;
  tokenMintA: Address;
  tokenMintB: Address;
  userTokenA: Address;
  tokenVaultA: Address;
  userTokenB: Address;
  tokenVaultB: Address;
  tickArrays: readonly [Address, Address, Address];
  oracle: Address;
  aToB: boolean;
  amountIn: bigint;
  minOut: bigint;
  sqrtPriceLimitX64?: bigint;
}): Ix {
  assertU64(p.amountIn, "orca-whirlpool amountIn");
  assertU64(p.minOut, "orca-whirlpool minOut", true);
  return {
    programAddress: ORCA_WHIRLPOOL_PROGRAM,
    accounts: [
      acct(p.tokenProgramA, "r"),
      acct(p.tokenProgramB, "r"),
      acct(MEMO_PROGRAM, "r"),
      acct(p.user, "rs"),
      acct(p.pool, "w"),
      acct(p.tokenMintA, "r"),
      acct(p.tokenMintB, "r"),
      acct(p.userTokenA, "w"),
      acct(p.tokenVaultA, "w"),
      acct(p.userTokenB, "w"),
      acct(p.tokenVaultB, "w"),
      acct(p.tickArrays[0], "w"),
      acct(p.tickArrays[1], "w"),
      acct(p.tickArrays[2], "w"),
      acct(p.oracle, "w"),
    ],
    data: concatBytes(
      SWAP_V2_DISC,
      writeU64Le(p.amountIn),
      writeU64Le(p.minOut),
      writeU128Le(p.sqrtPriceLimitX64 ?? 0n),
      Uint8Array.from([1, p.aToB ? 1 : 0, 0]),
    ),
  };
}

export function buildRaydiumClmmSwapIx(p: {
  user: Address;
  ammConfig: Address;
  pool: Address;
  userTokenIn: Address;
  userTokenOut: Address;
  vaultIn: Address;
  vaultOut: Address;
  observation: Address;
  mintIn: Address;
  mintOut: Address;
  bitmapExtension: Address | null;
  tickArrays: readonly Address[];
  amountIn: bigint;
  minOut: bigint;
  sqrtPriceLimitX64?: bigint;
}): Ix {
  assertU64(p.amountIn, "raydium-clmm amountIn");
  assertU64(p.minOut, "raydium-clmm minOut", true);
  return {
    programAddress: RAYDIUM_CLMM_PROGRAM,
    accounts: [
      acct(p.user, "rs"),
      acct(p.ammConfig, "r"),
      acct(p.pool, "w"),
      acct(p.userTokenIn, "w"),
      acct(p.userTokenOut, "w"),
      acct(p.vaultIn, "w"),
      acct(p.vaultOut, "w"),
      acct(p.observation, "w"),
      acct(TOKEN_PROGRAM, "r"),
      acct(TOKEN_2022_PROGRAM, "r"),
      acct(MEMO_PROGRAM, "r"),
      acct(p.mintIn, "r"),
      acct(p.mintOut, "r"),
      ...(p.bitmapExtension !== null ? [acct(p.bitmapExtension, "r")] : []),
      ...p.tickArrays.map((ta) => acct(ta, "w")),
    ],
    data: concatBytes(
      SWAP_V2_DISC,
      writeU64Le(p.amountIn),
      writeU64Le(p.minOut),
      writeU128Le(p.sqrtPriceLimitX64 ?? 0n),
      Uint8Array.from([1]),
    ),
  };
}

export const CLMM_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: ORCA_WHIRLPOOL_PROGRAM,
    label: "Orca Whirlpool",
    discriminators: [
      {
        bytes: SWAP_V2_DISC,
        name: "swap_v2",
        source: "https://github.com/orca-so/whirlpools (2026-12-11)",
      },
    ],
  },
  {
    program: RAYDIUM_CLMM_PROGRAM,
    label: "Raydium CLMM",
    discriminators: [
      {
        bytes: SWAP_V2_DISC,
        name: "swap_v2",
        source: "https://github.com/raydium-io/raydium-clmm (2026-12-11)",
      },
    ],
  },
];
