/**
 * StableSwap exact bigint Newton-Raphson invariant solver (`computeInvariantD`,
 * `computeReserveY`, `quoteStableSwap`), swap instruction builders, and rules for:
 * - Saber (SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ)
 * - Sanctum Infinity (5ocnV1qiCgaQR8Jb8xWnVbApfaygJ8tNoZfgPwsgx9kx)
 */
import { type Address, address } from "@solana/kit";
import { TOKEN_PROGRAM } from "../constants";
import type { Ix, SwapProgramRule } from "../types";
import {
  type AmmQuoteResult,
  acct,
  applySlippageFloor,
  assertU64,
  ceilDiv,
  computePriceImpactBps,
  concatBytes,
  U64_MAX,
  U128_MAX,
  writeU32Le,
  writeU64Le,
} from "./types";

export const SABER_PROGRAM: Address = address("SSwpkEEcbUqx4vtoEByFjSkhKdCT862DNVb52nZg1UZ");
export const SANCTUM_INFINITY_PROGRAM: Address = address(
  "5ocnV1qiCgaQR8Jb8xWnVbApfaygJ8tNoZfgPwsgx9kx",
);
export const SANCTUM_INF_POOL_STATE: Address = address(
  "AYhux5gJzCoeoc1PoJ1VxwPDe22RwcvpHviLDD1oCGvW",
);
export const SANCTUM_INF_LST_LIST: Address = address(
  "Gb7m4daakbVbrFLR33FKMDVMHAprRZ66CSYt4bpFwUgS",
);
export const SANCTUM_FLAT_SLAB_PROGRAM: Address = address(
  "s1b6NRXj6ygNu1QMKXh2H9LUR2aPApAAm1UQ2DjdhNV",
);
export const SANCTUM_FLAT_SLAB: Address = address("4T9YzXnmQFMyYi2nrxyXjhtUANavmCkxGCsU3GKaNjwT");

const SABER_SWAP_TAG = Uint8Array.from([1]);
const SANCTUM_SWAP_EXACT_IN_V2_TAG = Uint8Array.from([23]);

const U192_MAX = (1n << 192n) - 1n;
const MAX_NEWTON_ITERATIONS = 256;

export type StableWidth = "u64" | "u128";

const fit = (value: bigint, max: bigint): bigint | null =>
  value < 0n || value > max ? null : value;
const u192 = (value: bigint): bigint | null => fit(value, U192_MAX);
const absDiff = (a: bigint, b: bigint): bigint => (a > b ? a - b : b - a);
const maxForWidth = (w: StableWidth): bigint => (w === "u64" ? U64_MAX : U128_MAX);

/**
 * Two-asset Curve/Saber StableSwap invariant D via exact bigint Newton-Raphson.
 * Fails closed (null) on zero reserves, non-positive amp, U192 overflow, or non-convergence.
 */
export function computeInvariantD(
  amp: bigint,
  reserveA: bigint,
  reserveB: bigint,
  width: StableWidth = "u64",
): bigint | null {
  const max = maxForWidth(width);
  if (amp <= 0n || reserveA <= 0n || reserveB <= 0n) return null;
  if (fit(reserveA, max) === null || fit(reserveB, max) === null) return null;
  const sum = fit(reserveA + reserveB, max);
  const ann = fit(amp * 2n, U64_MAX);
  const a2 = fit(reserveA * 2n, max);
  const b2 = fit(reserveB * 2n, max);
  if (sum === null || ann === null || a2 === null || b2 === null) return null;
  const leverage = fit(sum * ann, U128_MAX);
  if (leverage === null) return null;

  let d = sum;
  for (let i = 0; i < MAX_NEWTON_ITERATIONS; i++) {
    let dProd = u192(d * d);
    if (dProd === null) return null;
    dProd /= a2;
    dProd = u192(dProd * d);
    if (dProd === null) return null;
    dProd /= b2;

    const prev = d;
    const t1 = u192(dProd * 2n);
    const t2 = t1 === null ? null : u192(t1 + leverage);
    const num = t2 === null ? null : u192(d * t2);
    const e1 = u192(d * (ann - 1n));
    const e2 = u192(dProd * 3n);
    const den = e1 === null || e2 === null ? null : u192(e1 + e2);
    if (num === null || den === null || den === 0n) return null;
    d = num / den;
    if (absDiff(d, prev) <= 1n) return d;
  }
  return null;
}

/** Solves the paired reserve `y` given updated `newReserveX` and invariant `D`. */
export function computeReserveY(
  amp: bigint,
  newReserveX: bigint,
  invariantD: bigint,
  width: StableWidth = "u64",
): bigint | null {
  const max = maxForWidth(width);
  if (amp <= 0n || newReserveX <= 0n || invariantD <= 0n) return null;
  const ann = fit(amp * 2n, U64_MAX);
  const x2 = fit(newReserveX * 2n, max);
  const ann2 = ann === null ? null : fit(ann * 2n, U64_MAX);
  if (ann === null || x2 === null || ann2 === null) return null;

  let c = u192(invariantD * invariantD);
  if (c === null) return null;
  c /= x2;
  c = u192(c * invariantD);
  if (c === null) return null;
  c /= ann2;
  const b = u192(invariantD / ann + newReserveX);
  if (b === null) return null;

  let y = invariantD;
  for (let i = 0; i < MAX_NEWTON_ITERATIONS; i++) {
    const prev = y;
    const yy = u192(y * y);
    const num = yy === null ? null : u192(yy + c);
    const y2 = u192(y * 2n);
    const y2b = y2 === null ? null : u192(y2 + b);
    if (num === null || y2b === null) return null;
    const den = y2b - invariantD;
    if (den <= 0n) return null;
    y = num / den;
    if (absDiff(y, prev) <= 1n) return fit(y, max);
  }
  return null;
}

export interface StableSwapQuoteParams {
  amountIn: bigint;
  reserveIn: bigint;
  reserveOut: bigint;
  amp: bigint;
  feeNumerator: bigint;
  feeDenominator: bigint;
  slippageBps: bigint;
  width?: StableWidth;
  paused?: boolean;
}

/**
 * Exact bigint StableSwap quote with Saber's conservative -1 output patch and ceiling fee.
 * Verifies post-swap invariant D' >= D; fails closed on any degenerate or paused pool.
 */
export function quoteStableSwap(p: StableSwapQuoteParams): AmmQuoteResult | null {
  if (p.paused) return null;
  const width = p.width ?? "u64";
  const max = maxForWidth(width);
  if (p.amountIn <= 0n || p.amountIn > U64_MAX) return null;
  if (p.reserveIn <= 0n || p.reserveOut <= 0n || p.amp <= 0n) return null;
  if (p.feeDenominator <= 0n || p.feeNumerator < 0n || p.feeNumerator >= p.feeDenominator) {
    return null;
  }

  const invariantBefore = computeInvariantD(p.amp, p.reserveIn, p.reserveOut, width);
  if (invariantBefore === null) return null;
  const nextReserveIn = fit(p.reserveIn + p.amountIn, max);
  if (nextReserveIn === null) return null;
  const nextReserveOut = computeReserveY(p.amp, nextReserveIn, invariantBefore, width);
  if (nextReserveOut === null || nextReserveOut >= p.reserveOut) return null;

  const grossOut = p.reserveOut - nextReserveOut - 1n;
  if (grossOut <= 0n) return null;
  const feeAmount = ceilDiv(grossOut * p.feeNumerator, p.feeDenominator);
  if (feeAmount === null || feeAmount >= grossOut) return null;
  const amountOut = grossOut - feeAmount;
  if (amountOut <= 0n || amountOut > U64_MAX) return null;

  const invariantAfter = computeInvariantD(p.amp, nextReserveIn, p.reserveOut - amountOut, width);
  if (invariantAfter === null || invariantAfter < invariantBefore) return null;

  const minOut = applySlippageFloor(amountOut, p.slippageBps);
  if (minOut === null) return null;
  return {
    amountOut,
    feeAmount,
    minOut,
    priceImpactBps: computePriceImpactBps(p.amountIn, amountOut),
  };
}

export function buildSaberSwapIx(p: {
  pool: Address;
  authority: Address;
  user: Address;
  userSource: Address;
  vaultSource: Address;
  vaultDestination: Address;
  userDestination: Address;
  adminFeeDestination: Address;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "saber amountIn");
  assertU64(p.minOut, "saber minOut", true);
  return {
    programAddress: SABER_PROGRAM,
    accounts: [
      acct(p.pool, "r"),
      acct(p.authority, "r"),
      acct(p.user, "rs"),
      acct(p.userSource, "w"),
      acct(p.vaultSource, "w"),
      acct(p.vaultDestination, "w"),
      acct(p.userDestination, "w"),
      acct(p.adminFeeDestination, "w"),
      acct(TOKEN_PROGRAM, "r"),
    ],
    data: concatBytes(SABER_SWAP_TAG, writeU64Le(p.amountIn), writeU64Le(p.minOut)),
  };
}

export interface SanctumSwapSide {
  mint: Address;
  index: number;
  tokenProgram: Address;
  reserves: Address;
  userAccount: Address;
  calcProgram: Address;
  calcAccounts: readonly Address[];
}

export function buildSanctumInfinitySwapIx(p: {
  signer: Address;
  input: SanctumSwapSide;
  output: SanctumSwapSide;
  amountIn: bigint;
  minOut: bigint;
}): Ix {
  assertU64(p.amountIn, "sanctum-infinity amountIn");
  assertU64(p.minOut, "sanctum-infinity minOut", true);
  const inCalcLen = 1 + p.input.calcAccounts.length;
  const outCalcLen = 1 + p.output.calcAccounts.length;
  if (inCalcLen > 255 || outCalcLen > 255) {
    throw new RangeError("sanctum-infinity: calculator account list too long");
  }
  return {
    programAddress: SANCTUM_INFINITY_PROGRAM,
    accounts: [
      acct(p.signer, "rs"),
      acct(p.input.mint, "r"),
      acct(p.output.mint, "r"),
      acct(p.input.userAccount, "w"),
      acct(p.output.userAccount, "w"),
      acct(p.input.tokenProgram, "r"),
      acct(p.output.tokenProgram, "r"),
      acct(SANCTUM_INF_POOL_STATE, "w"),
      acct(SANCTUM_INF_LST_LIST, "w"),
      acct(p.input.reserves, "w"),
      acct(p.output.reserves, "w"),
      acct(p.input.calcProgram, "r"),
      ...p.input.calcAccounts.map((a) => acct(a, "r")),
      acct(p.output.calcProgram, "r"),
      ...p.output.calcAccounts.map((a) => acct(a, "r")),
      acct(SANCTUM_FLAT_SLAB_PROGRAM, "r"),
      acct(SANCTUM_FLAT_SLAB, "r"),
    ],
    data: concatBytes(
      SANCTUM_SWAP_EXACT_IN_V2_TAG,
      Uint8Array.from([inCalcLen, outCalcLen]),
      writeU32Le(p.input.index),
      writeU32Le(p.output.index),
      writeU64Le(p.minOut),
      writeU64Le(p.amountIn),
    ),
  };
}

export const STABLESWAP_PROGRAM_RULES: readonly SwapProgramRule[] = [
  {
    program: SABER_PROGRAM,
    label: "Saber StableSwap",
    discriminators: [
      {
        bytes: SABER_SWAP_TAG,
        name: "Swap",
        source: "https://github.com/saber-hq/stable-swap (2026-12-11)",
      },
    ],
  },
  {
    program: SANCTUM_INFINITY_PROGRAM,
    label: "Sanctum Infinity",
    discriminators: [
      {
        bytes: SANCTUM_SWAP_EXACT_IN_V2_TAG,
        name: "SwapExactInV2",
        source: "https://github.com/igneous-labs/S (2026-12-11)",
      },
    ],
  },
];
