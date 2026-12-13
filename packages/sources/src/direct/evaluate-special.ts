/**
 * Shared evaluation types, SPL vault balance reader, constant-product/CLMM evaluators,
 * and PDA/stake-pool evaluators (`pumpfun`, `sanctum`) for direct on-chain Solana venues.
 */
import { type Address, address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  decodePumpfunBondingCurve,
  PUMPFUN_PROGRAM,
  quotePumpfunBondingCurve,
} from "@upb/solana/amm/bonding";
import { MAX_SQRT_PRICE_X64, MIN_SQRT_PRICE_X64, quoteClmmSingleStep } from "@upb/solana/amm/clmm";
import { quoteConstantProduct } from "@upb/solana/amm/cpmm";
import type { RaydiumAmmV4PoolState, RaydiumCpmmPoolState } from "@upb/solana/amm/decoders";
import type { SaberPoolState } from "@upb/solana/amm/decoders-market";
import {
  decodeSplStakePool,
  quoteStakePoolDepositSol,
  SPL_STAKE_POOL_PROGRAM,
  type SplStakePoolState,
} from "@upb/solana/amm/stake-clob";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo } from "@upb/solana/types";
import {
  type DirectPoolSpec,
  type DirectVenueProviderId,
  findStakePoolForLst,
  SOL_MINT,
  type StakePoolSpec,
} from "./pools-directory";
import type { DirectRpcReader } from "./rpc-cache";

const SPL_AMOUNT_OFFSET = 64;
const MIN_SPL_ACCOUNT_BYTES = 72;
const encAddr = getAddressEncoder();
const BONDING_CURVE_SEED = new TextEncoder().encode("bonding-curve");

export type DirectEvaluation = {
  readonly venue: DirectVenueProviderId;
  readonly label: string;
  readonly poolAddress: Address;
  readonly out: Raw;
  readonly minOut: Raw;
  readonly priceImpactBps: bigint;
  readonly isZeroToOne: boolean;
  readonly buildData:
    | {
        readonly kind: "raydium_cpmm";
        readonly spec: DirectPoolSpec;
        readonly state: RaydiumCpmmPoolState;
      }
    | {
        readonly kind: "raydium_amm";
        readonly spec: DirectPoolSpec;
        readonly state: RaydiumAmmV4PoolState;
      }
    | { readonly kind: "saber"; readonly spec: DirectPoolSpec; readonly state: SaberPoolState }
    | { readonly kind: "sanctum"; readonly spec: StakePoolSpec; readonly state: SplStakePoolState }
    | { readonly kind: "quote_only" };
};

export type FetchEvalResult =
  | { readonly ok: true; readonly evaluations: readonly DirectEvaluation[] }
  | { readonly ok: false; readonly status: "unavailable" | "timeout" };

export function readSplBalance(account: AccountInfo | null | undefined): bigint | null {
  if (account === null || account === undefined) return null;
  if (account.owner !== TOKEN_PROGRAM && account.owner !== TOKEN_2022_PROGRAM) return null;
  if (account.data.length < MIN_SPL_ACCOUNT_BYTES) return null;
  return new DataView(
    account.data.buffer,
    account.data.byteOffset + SPL_AMOUNT_OFFSET,
    8,
  ).getBigUint64(0, true);
}

function clmmTargetBound(sqrtPriceX64: bigint, aToB: boolean): bigint {
  // Conservative +/-2% single-step price bound so quotes without tick-array walks stay bounded.
  const delta = sqrtPriceX64 / 50n;
  const bound = aToB ? sqrtPriceX64 - delta : sqrtPriceX64 + delta;
  if (bound < MIN_SQRT_PRICE_X64) return MIN_SQRT_PRICE_X64;
  if (bound > MAX_SQRT_PRICE_X64) return MAX_SQRT_PRICE_X64;
  return bound;
}

export function evalCpVaultPool(
  spec: DirectPoolSpec,
  mint0: Address,
  mint1: Address,
  res0: bigint,
  res1: bigint,
  feeNum: bigint,
  feeDenom: bigint,
  paused: boolean,
  request: QuoteRequest,
  buildData: DirectEvaluation["buildData"],
): DirectEvaluation | null {
  const sellAddr = address(request.sell);
  const buyAddr = address(request.buy);
  const z = mint0 === sellAddr && mint1 === buyAddr;
  const r = mint1 === sellAddr && mint0 === buyAddr;
  if (!z && !r) return null;
  const q = quoteConstantProduct({
    amountIn: request.amount,
    reserveIn: z ? res0 : res1,
    reserveOut: z ? res1 : res0,
    feeNumerator: feeNum,
    feeDenominator: feeDenom,
    slippageBps: BigInt(request.slippageBps),
    paused,
  });
  if (q === null) return null;
  return {
    venue: spec.venue,
    label: spec.label,
    poolAddress: spec.poolAddress,
    out: raw(q.amountOut),
    minOut: raw(q.minOut),
    priceImpactBps: q.priceImpactBps,
    isZeroToOne: z,
    buildData,
  };
}

export function evalClmm(
  spec: DirectPoolSpec,
  mint0: Address,
  mint1: Address,
  sqrtPriceX64: bigint,
  liquidity: bigint,
  feeRate: bigint,
  paused: boolean,
  request: QuoteRequest,
): DirectEvaluation | null {
  const sellAddr = address(request.sell);
  const buyAddr = address(request.buy);
  const aToB = mint0 === sellAddr && mint1 === buyAddr;
  const bToA = mint1 === sellAddr && mint0 === buyAddr;
  if (!aToB && !bToA) return null;
  const q = quoteClmmSingleStep({
    amountIn: request.amount,
    sqrtPriceX64,
    sqrtPriceTargetX64: clmmTargetBound(sqrtPriceX64, aToB),
    liquidity,
    feeRate,
    aToB,
    slippageBps: BigInt(request.slippageBps),
    paused,
  });
  if (q === null || q.reachedTarget) return null;
  return {
    venue: spec.venue,
    label: spec.label,
    poolAddress: spec.poolAddress,
    out: raw(q.amountOut),
    minOut: raw(q.minOut),
    priceImpactBps: q.priceImpactBps,
    isZeroToOne: aToB,
    buildData: { kind: "quote_only" },
  };
}

export async function evaluatePumpfun(
  reader: DirectRpcReader,
  request: QuoteRequest,
  signal: AbortSignal,
  bypassCache: boolean,
): Promise<FetchEvalResult> {
  const isBuy = request.sell === SOL_MINT;
  const isSell = request.buy === SOL_MINT;
  if (!isBuy && !isSell) return { ok: true, evaluations: [] };
  const tokenMint = isBuy ? request.buy : request.sell;
  let curveAddr: Address;
  try {
    [curveAddr] = await getProgramDerivedAddress({
      programAddress: PUMPFUN_PROGRAM,
      seeds: [BONDING_CURVE_SEED, encAddr.encode(address(tokenMint))],
    });
  } catch {
    return { ok: true, evaluations: [] };
  }
  let accs: (AccountInfo | null)[];
  try {
    accs = await reader.getMultipleAccounts([curveAddr], signal, { bypassCache });
  } catch {
    return { ok: false, status: signal.aborted ? "timeout" : "unavailable" };
  }
  const acc = accs[0] ?? null;
  if (acc === null || acc.owner !== PUMPFUN_PROGRAM) return { ok: true, evaluations: [] };
  const curve = decodePumpfunBondingCurve(acc.data);
  if (curve === null) return { ok: true, evaluations: [] };
  const q = quotePumpfunBondingCurve({
    curve,
    side: isBuy ? "buy" : "sell",
    amountIn: request.amount,
    slippageBps: BigInt(request.slippageBps),
  });
  if (q === null) return { ok: true, evaluations: [] };
  return {
    ok: true,
    evaluations: [
      {
        venue: "pumpfun",
        label: "pump.fun Bonding Curve",
        poolAddress: curveAddr,
        out: raw(q.amountOut),
        minOut: raw(q.minOut),
        priceImpactBps: q.priceImpactBps,
        isZeroToOne: isBuy,
        buildData: { kind: "quote_only" },
      },
    ],
  };
}

export async function evaluateSanctum(
  reader: DirectRpcReader,
  request: QuoteRequest,
  signal: AbortSignal,
  bypassCache: boolean,
): Promise<FetchEvalResult> {
  if (request.sell !== SOL_MINT) return { ok: true, evaluations: [] };
  const spec = findStakePoolForLst(request.buy);
  if (spec === null) return { ok: true, evaluations: [] };
  let accs: (AccountInfo | null)[];
  try {
    accs = await reader.getMultipleAccounts([spec.stakePool], signal, { bypassCache });
  } catch {
    return { ok: false, status: signal.aborted ? "timeout" : "unavailable" };
  }
  const acc = accs[0] ?? null;
  if (acc === null || acc.owner !== SPL_STAKE_POOL_PROGRAM) return { ok: true, evaluations: [] };
  const state = decodeSplStakePool(acc.data);
  if (state === null || state.poolMint !== address(request.buy)) {
    return { ok: true, evaluations: [] };
  }
  const q = quoteStakePoolDepositSol({
    lamportsIn: request.amount,
    totalLamports: state.totalLamports,
    poolTokenSupply: state.poolTokenSupply,
    solDepositFee: state.solDepositFee,
    slippageBps: BigInt(request.slippageBps),
  });
  if (q === null) return { ok: true, evaluations: [] };
  return {
    ok: true,
    evaluations: [
      {
        venue: "sanctum",
        label: spec.label,
        poolAddress: spec.stakePool,
        out: raw(q.amountOut),
        minOut: raw(q.minOut),
        priceImpactBps: q.priceImpactBps,
        isZeroToOne: true,
        buildData: { kind: "sanctum", spec, state },
      },
    ],
  };
}
