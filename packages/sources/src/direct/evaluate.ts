/**
 * Directory-driven on-chain pool evaluation across direct Solana AMMs, CLMMs, DLMMs, and
 * StableSwap pools using the shared coalescing RPC reader. Fails closed on bad bytes or RPC errors.
 */
import { type Address, address } from "@solana/kit";
import { raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { DOOAR_PROGRAM, decodeDooarPool } from "@upb/solana/amm/bonding";
import {
  PUMPSWAP_PROGRAM,
  RAYDIUM_AMM_V4_PROGRAM,
  RAYDIUM_CPMM_PROGRAM,
} from "@upb/solana/amm/cpmm";
import {
  decodeDlmmPairHeader,
  decodeRaydiumAmmV4Pool,
  decodeRaydiumCpmmPool,
} from "@upb/solana/amm/decoders";
import { decodePumpSwapPool } from "@upb/solana/amm/decoders-extra";
import { decodeSaberPool } from "@upb/solana/amm/decoders-market";
import { binPriceQ64, METEORA_DLMM_PROGRAM, quoteDlmmBins } from "@upb/solana/amm/dlmm";
import { quoteStableSwap, SABER_PROGRAM } from "@upb/solana/amm/stableswap";
import type { AccountInfo } from "@upb/solana/types";
import { matchClmmPool } from "./evaluate-clmm";
import {
  type DirectEvaluation,
  evalCpVaultPool,
  evaluatePumpfun,
  evaluateSanctum,
  type FetchEvalResult,
  readSplBalance,
} from "./evaluate-special";
import { type DirectPoolSpec, type DirectVenueProviderId, findVenuePools } from "./pools-directory";
import type { DirectRpcReader } from "./rpc-cache";

export type { DirectEvaluation, FetchEvalResult };

interface VaultJob {
  readonly vaultA: Address;
  readonly vaultB: Address;
  readonly run: (resA: bigint, resB: bigint) => DirectEvaluation | null;
}

const QUOTE_ONLY: DirectEvaluation["buildData"] = { kind: "quote_only" };

function makeVaultJob(
  venue: DirectVenueProviderId,
  spec: DirectPoolSpec,
  acc: AccountInfo,
  req: QuoteRequest,
): VaultJob | null {
  if (venue === "raydium_cpmm" && acc.owner === RAYDIUM_CPMM_PROGRAM) {
    const s = decodeRaydiumCpmmPool(acc.data);
    if (s === null) return null;
    const fee0 = s.protocolFees0 + s.fundFees0 + s.creatorFees0;
    const fee1 = s.protocolFees1 + s.fundFees1 + s.creatorFees1;
    return {
      vaultA: s.token0Vault,
      vaultB: s.token1Vault,
      run: (a, b) =>
        evalCpVaultPool(
          spec,
          s.token0Mint,
          s.token1Mint,
          a - fee0,
          b - fee1,
          spec.feeNum,
          spec.feeDenom,
          s.swapsDisabled,
          req,
          { kind: "raydium_cpmm", spec, state: s },
        ),
    };
  }
  if (venue === "raydium_amm" && acc.owner === RAYDIUM_AMM_V4_PROGRAM) {
    const s = decodeRaydiumAmmV4Pool(acc.data);
    if (s === null) return null;
    const paused = s.status !== 6n && s.status !== 1n;
    return {
      vaultA: s.coinVault,
      vaultB: s.pcVault,
      run: (a, b) =>
        evalCpVaultPool(
          spec,
          s.coinMint,
          s.pcMint,
          a - s.needTakePnlCoin,
          b - s.needTakePnlPc,
          s.swapFeeNumerator,
          s.swapFeeDenominator,
          paused,
          req,
          { kind: "raydium_amm", spec, state: s },
        ),
    };
  }
  if (venue === "pumpswap" && acc.owner === PUMPSWAP_PROGRAM) {
    const s = decodePumpSwapPool(acc.data);
    if (s === null) return null;
    return {
      vaultA: s.poolBaseTokenAccount,
      vaultB: s.poolQuoteTokenAccount,
      run: (a, b) =>
        evalCpVaultPool(
          spec,
          s.baseMint,
          s.quoteMint,
          a,
          b,
          spec.feeNum,
          spec.feeDenom,
          false,
          req,
          QUOTE_ONLY,
        ),
    };
  }
  if (venue === "dooar" && acc.owner === DOOAR_PROGRAM) {
    const s = decodeDooarPool(acc.data);
    if (s === null) return null;
    return {
      vaultA: s.tokenA,
      vaultB: s.tokenB,
      run: (a, b) =>
        evalCpVaultPool(
          spec,
          s.mintA,
          s.mintB,
          a,
          b,
          s.tradeFeeNumerator,
          s.tradeFeeDenominator,
          false,
          req,
          QUOTE_ONLY,
        ),
    };
  }
  if (venue === "saber" && acc.owner === SABER_PROGRAM) {
    const s = decodeSaberPool(acc.data);
    if (s === null || !s.isInitialized) return null;
    return {
      vaultA: s.reservesA,
      vaultB: s.reservesB,
      run: (a, b) => {
        const z = s.mintA === address(req.sell) && s.mintB === address(req.buy);
        const r = s.mintB === address(req.sell) && s.mintA === address(req.buy);
        if (!z && !r) return null;
        const q = quoteStableSwap({
          amountIn: req.amount,
          reserveIn: z ? a : b,
          reserveOut: z ? b : a,
          amp: s.targetAmp > 0n ? s.targetAmp : s.initialAmp,
          feeNumerator: s.tradeFeeDenominator > 0n ? s.tradeFeeNumerator : spec.feeNum,
          feeDenominator: s.tradeFeeDenominator > 0n ? s.tradeFeeDenominator : spec.feeDenom,
          slippageBps: BigInt(req.slippageBps),
          paused: s.isPaused,
        });
        return (
          q && {
            venue: "saber",
            label: spec.label,
            poolAddress: spec.poolAddress,
            out: raw(q.amountOut),
            minOut: raw(q.minOut),
            priceImpactBps: q.priceImpactBps,
            isZeroToOne: z,
            buildData: { kind: "saber", spec, state: s },
          }
        );
      },
    };
  }
  if (venue === "meteora_dlmm" && acc.owner === METEORA_DLMM_PROGRAM) {
    const s = decodeDlmmPairHeader(acc.data);
    if (s === null || s.disabled || binPriceQ64(s.activeId, s.binStep) === null) return null;
    return {
      vaultA: s.reserveX,
      vaultB: s.reserveY,
      run: (a, b) => {
        const swapForY = s.tokenXMint === address(req.sell) && s.tokenYMint === address(req.buy);
        const rev = s.tokenYMint === address(req.sell) && s.tokenXMint === address(req.buy);
        if (!swapForY && !rev) return null;
        const q = quoteDlmmBins({
          amountIn: req.amount,
          binStep: s.binStep,
          feeRate: (spec.feeNum * 1_000_000_000n) / spec.feeDenom,
          swapForY,
          bins: [{ binId: s.activeId, amountX: a / 10n, amountY: b / 10n }],
          slippageBps: BigInt(req.slippageBps),
        });
        return (
          q && {
            venue: "meteora_dlmm",
            label: spec.label,
            poolAddress: spec.poolAddress,
            out: raw(q.amountOut),
            minOut: raw(q.minOut),
            priceImpactBps: q.priceImpactBps,
            isZeroToOne: swapForY,
            buildData: QUOTE_ONLY,
          }
        );
      },
    };
  }
  return null;
}

export async function evaluateDirectVenue(
  venue: DirectVenueProviderId,
  reader: DirectRpcReader,
  request: QuoteRequest,
  signal: AbortSignal,
  pools?: readonly DirectPoolSpec[],
  bypassCache = false,
): Promise<FetchEvalResult> {
  if (signal.aborted) return { ok: false, status: "timeout" };
  if (venue === "pumpfun") return evaluatePumpfun(reader, request, signal, bypassCache);
  if (venue === "sanctum") return evaluateSanctum(reader, request, signal, bypassCache);

  const specs = findVenuePools(venue, request.sell, request.buy, pools);
  if (specs.length === 0) return { ok: true, evaluations: [] };

  let poolAccs: (AccountInfo | null)[];
  try {
    poolAccs = await reader.getMultipleAccounts(
      specs.map((s) => s.poolAddress),
      signal,
      { bypassCache },
    );
  } catch {
    return { ok: false, status: signal.aborted ? "timeout" : "unavailable" };
  }
  if (signal.aborted) return { ok: false, status: "timeout" };

  const evaluations: DirectEvaluation[] = [];
  const vaultJobs: VaultJob[] = [];
  for (let i = 0; i < specs.length; i += 1) {
    const spec = specs[i];
    const acc = poolAccs[i] ?? null;
    if (spec === undefined || acc === null) continue;
    const clmmHit = matchClmmPool(venue, spec, acc, request);
    if (clmmHit !== null) evaluations.push(clmmHit);
    else {
      const job = makeVaultJob(venue, spec, acc, request);
      if (job !== null) vaultJobs.push(job);
    }
  }

  if (vaultJobs.length > 0) {
    let vaultAccs: (AccountInfo | null)[];
    try {
      vaultAccs = await reader.getMultipleAccounts(
        vaultJobs.flatMap((j) => [j.vaultA, j.vaultB]),
        signal,
        { bypassCache },
      );
    } catch {
      return { ok: false, status: signal.aborted ? "timeout" : "unavailable" };
    }
    for (let i = 0; i < vaultJobs.length; i += 1) {
      const job = vaultJobs[i];
      if (job === undefined) continue;
      const resA = readSplBalance(vaultAccs[i * 2]);
      const resB = readSplBalance(vaultAccs[i * 2 + 1]);
      if (resA === null || resB === null) continue;
      const hit = job.run(resA, resB);
      if (hit !== null) evaluations.push(hit);
    }
  }
  return { ok: true, evaluations };
}
