/**
 * LiquidMesh route connectivity, amount conservation, mint-echo, and slippage-floor checks:
 * - Quote echo: input/output mints and exact input amount match the request, output > 0.
 * - Route plans: split plan amounts sum to the exact input amount, every sub-router chain
 *   connects `request.sell -> ... -> request.buy`, and each hop's DEX weights sum to 100.
 * - Swap instruction: mints match the request, `amount_in === request.amount`,
 *   `expect_amount_out === quotedOut`, and `min_return` sits in
 *   `[floorAfterSlippage(quotedOut, slippageBps), quotedOut]`.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import { type Mint, type Raw, raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { readU64, sameKey } from "../instruction";
import { SWAP_ACCOUNTS, SWAP_DATA } from "./program";

export interface LiquidMeshSwapInfoDex {
  readonly dex: string;
  readonly poolAddress: string;
  readonly weight: number;
  readonly extraInfo?: string;
  readonly reverse?: boolean;
}

export interface LiquidMeshSwapInfoSubRouter {
  readonly fromToken: string;
  readonly toToken: string;
  readonly dexes: readonly LiquidMeshSwapInfoDex[];
}

export interface LiquidMeshSwapInfoPlan {
  readonly amount: string;
  readonly router: string;
  readonly subRouters: readonly LiquidMeshSwapInfoSubRouter[];
}

/** Sanitized `swapInfo` sent back to `POST /v1/sol/swap` (only documented validated fields). */
export interface LiquidMeshSwapInfo {
  readonly inputToken: string;
  readonly inputAmount: string;
  readonly outputToken: string;
  readonly outputAmount: string;
  readonly routePlans: readonly LiquidMeshSwapInfoPlan[];
}

export type RouteCheckResult =
  | { ok: true }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): RouteCheckResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

/** Verifies quote mints, exact non-zero input amount, positive output, and positive floor. */
export function checkLiquidMeshQuoteEcho(
  request: QuoteRequest,
  inMint: Mint,
  outMint: Mint,
  amountIn: Raw,
  out: Raw,
  floor: Raw,
): RouteCheckResult {
  const echo = checkEcho(request, {
    inMint,
    outMint,
    amountIn,
    out,
    providerMin: floor,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  if (request.amount <= 0n) return bad("amount_mismatch");
  if (floor <= 0n) return { ok: false, status: "no_route", reason: "zero_floor" };
  return { ok: true };
}

/** Verifies split route plan conservation, connectivity, and hop weights. */
export function checkLiquidMeshRoutePlans(
  request: QuoteRequest,
  swapInfo: LiquidMeshSwapInfo,
): RouteCheckResult {
  if (swapInfo.routePlans.length === 0) return bad("empty_route_plans");
  let plannedTotal = 0n;
  for (const plan of swapInfo.routePlans) {
    let planAmount: Raw;
    try {
      planAmount = raw(plan.amount);
    } catch {
      return bad("plan_amount");
    }
    if (planAmount <= 0n) return bad("plan_amount");
    plannedTotal += planAmount;
    if (plannedTotal > request.amount) return bad("plan_amount_overflow");

    if (plan.subRouters.length === 0) return bad("empty_sub_routers");
    let cursor: string = request.sell;
    for (const step of plan.subRouters) {
      if (step.fromToken !== cursor) return bad("disconnected_route");
      if (step.fromToken === step.toToken) return bad("self_loop_hop");
      let weightSum = 0;
      for (const d of step.dexes) {
        if (!Number.isInteger(d.weight) || d.weight < 1 || d.weight > 100) {
          return bad("hop_weight");
        }
        weightSum += d.weight;
      }
      if (weightSum !== 100) return bad("hop_weight_sum");
      cursor = step.toToken;
    }
    if (cursor !== request.buy) return bad("route_end_mismatch");
  }
  if (plannedTotal !== request.amount) return bad("plan_amount_mismatch");
  return { ok: true };
}

/** Verifies quote mints, exact input amount, positive floor, and connected split route plans. */
export function checkLiquidMeshQuoteRoute(
  request: QuoteRequest,
  swapInfo: LiquidMeshSwapInfo,
  inMint: Mint,
  outMint: Mint,
  amountIn: Raw,
  out: Raw,
  floor: Raw,
): RouteCheckResult {
  const echo = checkLiquidMeshQuoteEcho(request, inMint, outMint, amountIn, out, floor);
  if (!echo.ok) return echo;
  return checkLiquidMeshRoutePlans(request, swapInfo);
}

export type SwapAmountCheckResult = { ok: true; providerMin: Raw } | { ok: false; reason: string };

/** Verifies the unpacked swap instruction's mints, exact input/output amounts, and slippage floor. */
export function checkLiquidMeshSwapAmounts(
  swap: Ix,
  request: QuoteRequest,
  quotedOut: Raw,
): SwapAmountCheckResult {
  if (
    !sameKey(swap.accounts[SWAP_ACCOUNTS.inputMint]?.address, request.sell) ||
    !sameKey(swap.accounts[SWAP_ACCOUNTS.outputMint]?.address, request.buy)
  ) {
    return { ok: false, reason: "swap_mints" };
  }
  const amountIn = readU64(swap.data, SWAP_DATA.amountIn);
  if (amountIn !== request.amount) return { ok: false, reason: "swap_amount" };
  const expectOut = readU64(swap.data, SWAP_DATA.expectAmountOut);
  if (expectOut !== quotedOut) return { ok: false, reason: "swap_quoted_out" };
  const minReturn = readU64(swap.data, SWAP_DATA.minReturn);
  if (minReturn === null) return { ok: false, reason: "swap_minimum" };
  const floor = floorAfterSlippage(quotedOut, request.slippageBps);
  if (minReturn < floor) return { ok: false, reason: "min_below_floor" };
  if (minReturn > quotedOut) return { ok: false, reason: "min_above_out" };
  return { ok: true, providerMin: raw(minReturn) };
}
