/**
 * Pure on-chain pool decoding and exact bigint invariant evaluation for the Direct AMM provider.
 * Fetches pool state + SPL/Token-2022 vault balances via batched `getMultipleAccounts` calls and
 * fails closed (null) on any missing account, mismatched owner, paused pool, or zero reserve.
 */
import { type Address, address } from "@solana/kit";
import { type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { quoteConstantProduct, RAYDIUM_CPMM_PROGRAM } from "@upb/solana/amm/cpmm";
import { decodeRaydiumCpmmPool, type RaydiumCpmmPoolState } from "@upb/solana/amm/decoders";
import { decodeSaberPool, type SaberPoolState } from "@upb/solana/amm/decoders-market";
import { quoteStableSwap, SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { AccountInfo, Rpc } from "@upb/solana/types";
import type { DirectAmmPoolSpec } from "./pools";

const SPL_AMOUNT_OFFSET = 64;
const MIN_SPL_ACCOUNT_BYTES = 72;

export type DecodedPool =
  | {
      readonly spec: DirectAmmPoolSpec;
      readonly kind: "raydium-cpmm";
      readonly state: RaydiumCpmmPoolState;
    }
  | { readonly spec: DirectAmmPoolSpec; readonly kind: "saber"; readonly state: SaberPoolState };

export interface EvaluatedPool {
  readonly decoded: DecodedPool;
  readonly out: Raw;
  readonly minOut: Raw;
  readonly priceImpactBps: bigint;
  readonly isZeroToOne: boolean;
}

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

export function decodePoolAccount(
  spec: DirectAmmPoolSpec,
  acc: AccountInfo | null,
): DecodedPool | null {
  if (acc === null) return null;
  if (spec.venue === "raydium-cpmm") {
    if (acc.owner !== RAYDIUM_CPMM_PROGRAM) return null;
    const state = decodeRaydiumCpmmPool(acc.data);
    return state !== null ? { spec, kind: "raydium-cpmm", state } : null;
  }
  if (acc.owner !== SABER_PROGRAM) return null;
  const state = decodeSaberPool(acc.data);
  return state?.isInitialized ? { spec, kind: "saber", state } : null;
}

export function evaluatePool(
  decoded: DecodedPool,
  vaultA: AccountInfo | null | undefined,
  vaultB: AccountInfo | null | undefined,
  request: QuoteRequest,
): EvaluatedPool | null {
  const rawA = readSplBalance(vaultA);
  const rawB = readSplBalance(vaultB);
  if (rawA === null || rawB === null) return null;

  const sellAddr = address(request.sell);
  const buyAddr = address(request.buy);

  if (decoded.kind === "raydium-cpmm") {
    const s = decoded.state;
    const zeroToOne = s.token0Mint === sellAddr && s.token1Mint === buyAddr;
    const oneToZero = s.token1Mint === sellAddr && s.token0Mint === buyAddr;
    if (!zeroToOne && !oneToZero) return null;
    const net0 = rawA - (s.protocolFees0 + s.fundFees0 + s.creatorFees0);
    const net1 = rawB - (s.protocolFees1 + s.fundFees1 + s.creatorFees1);
    if (net0 <= 0n || net1 <= 0n) return null;
    const q = quoteConstantProduct({
      amountIn: request.amount,
      reserveIn: zeroToOne ? net0 : net1,
      reserveOut: zeroToOne ? net1 : net0,
      feeNumerator: decoded.spec.feeNum,
      feeDenominator: decoded.spec.feeDenom,
      slippageBps: BigInt(request.slippageBps),
      paused: s.swapsDisabled,
    });
    if (q === null) return null;
    return {
      decoded,
      out: raw(q.amountOut),
      minOut: raw(q.minOut),
      priceImpactBps: q.priceImpactBps,
      isZeroToOne: zeroToOne,
    };
  }

  const s = decoded.state;
  const zeroToOne = s.mintA === sellAddr && s.mintB === buyAddr;
  const oneToZero = s.mintB === sellAddr && s.mintA === buyAddr;
  if (!zeroToOne && !oneToZero) return null;
  const amp = s.targetAmp > 0n ? s.targetAmp : s.initialAmp;
  const feeNum = s.tradeFeeDenominator > 0n ? s.tradeFeeNumerator : decoded.spec.feeNum;
  const feeDen = s.tradeFeeDenominator > 0n ? s.tradeFeeDenominator : decoded.spec.feeDenom;
  const q = quoteStableSwap({
    amountIn: request.amount,
    reserveIn: zeroToOne ? rawA : rawB,
    reserveOut: zeroToOne ? rawB : rawA,
    amp,
    feeNumerator: feeNum,
    feeDenominator: feeDen,
    slippageBps: BigInt(request.slippageBps),
    paused: s.isPaused,
  });
  if (q === null) return null;
  return {
    decoded,
    out: raw(q.amountOut),
    minOut: raw(q.minOut),
    priceImpactBps: q.priceImpactBps,
    isZeroToOne: zeroToOne,
  };
}

export async function fetchEvaluatedPools(
  rpc: Pick<Rpc, "getMultipleAccounts">,
  specs: readonly DirectAmmPoolSpec[],
  request: QuoteRequest,
  signal: AbortSignal,
): Promise<
  { ok: true; evaluated: EvaluatedPool[] } | { ok: false; status: "unavailable" | "timeout" }
> {
  if (signal.aborted) return { ok: false, status: "timeout" };
  let poolAccs: (AccountInfo | null)[];
  try {
    poolAccs = await rpc.getMultipleAccounts(specs.map((p) => p.poolAddress));
  } catch {
    return { ok: false, status: "unavailable" };
  }
  if (signal.aborted) return { ok: false, status: "timeout" };

  const decoded: DecodedPool[] = [];
  const vaultAddrs: Address[] = [];
  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i];
    if (spec === undefined) continue;
    const dec = decodePoolAccount(spec, poolAccs[i] ?? null);
    if (dec === null) continue;
    decoded.push(dec);
    if (dec.kind === "raydium-cpmm") {
      vaultAddrs.push(dec.state.token0Vault, dec.state.token1Vault);
    } else {
      vaultAddrs.push(dec.state.reservesA, dec.state.reservesB);
    }
  }
  if (decoded.length === 0) return { ok: true, evaluated: [] };

  let vaultAccs: (AccountInfo | null)[];
  try {
    vaultAccs = await rpc.getMultipleAccounts(vaultAddrs);
  } catch {
    return { ok: false, status: "unavailable" };
  }
  if (signal.aborted) return { ok: false, status: "timeout" };

  const evaluated: EvaluatedPool[] = [];
  for (let i = 0; i < decoded.length; i += 1) {
    const dec = decoded[i];
    if (dec === undefined) continue;
    const hit = evaluatePool(dec, vaultAccs[i * 2], vaultAccs[i * 2 + 1], request);
    if (hit !== null) evaluated.push(hit);
  }
  return { ok: true, evaluated };
}
