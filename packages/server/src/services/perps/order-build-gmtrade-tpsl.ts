/**
 * GMTrade (GMX-Solana) TP/SL trigger decrease (`LimitDecrease` / `StopLossDecrease`)
 * and full/partial market close (`MarketDecrease`) instruction builders.
 */
import { parseDecimal } from "@upb/core/decimal";
import { ApiError } from "@upb/core/model/errors";
import { buildGmtradeMarketOrderIxs } from "@upb/solana/perps/gmtrade";
import {
  GMTRADE_MARKET_DECIMALS,
  GMTRADE_MIN_EXECUTION_LAMPORTS,
  GMTRADE_ORDER_KIND_LIMIT_DECREASE,
  GMTRADE_ORDER_KIND_MARKET_DECREASE,
  GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
  GMTRADE_SWAP_TYPE_NO_SWAP,
  GMTRADE_USDC_MINT,
  type GmtradeMarketMeta,
  type GmtradePositionState,
} from "@upb/solana/perps/gmtrade-state";
import type { Address, Ix } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";

export function parseGmtradeUnitPrice(priceUsd: string, indexTokenDecimals: number): bigint | null {
  const unitScale = GMTRADE_MARKET_DECIMALS - indexTokenDecimals;
  if (unitScale < 0 || unitScale > 20) return null;
  const parsed = parseDecimal(priceUsd.trim(), unitScale, "truncate");
  return parsed.ok && parsed.value > 0n ? parsed.value : null;
}

export function computeGmtradeAcceptablePrice(
  priceUsd: string,
  indexTokenDecimals: number,
  slipUp: boolean,
): bigint | null {
  const unit = parseGmtradeUnitPrice(priceUsd, indexTokenDecimals);
  if (unit === null) return null;
  return slipUp ? (unit * 101n) / 100n : (unit * 99n) / 100n;
}

export interface GmtradeTriggerContext {
  readonly walletAddr: Address;
  readonly marketMeta: GmtradeMarketMeta;
  readonly indexDecimals: number;
  readonly isLong: boolean;
  readonly isCollateralLong: boolean;
  readonly random: RandomFn;
}

export async function buildGmtradeTriggerDecreaseIxs(
  ctx: GmtradeTriggerContext,
  params: {
    readonly kind:
      | typeof GMTRADE_ORDER_KIND_LIMIT_DECREASE
      | typeof GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE;
    readonly triggerPriceUsd: string;
    readonly sizeUsdE20: bigint;
    readonly needsPrepareUser: boolean;
  },
): Promise<readonly Ix[]> {
  const trig = parseGmtradeUnitPrice(params.triggerPriceUsd, ctx.indexDecimals);
  const acc = computeGmtradeAcceptablePrice(params.triggerPriceUsd, ctx.indexDecimals, !ctx.isLong);
  if (trig === null || acc === null) {
    throw new ApiError("bad_request", "Invalid GMTrade trigger price");
  }
  return buildGmtradeMarketOrderIxs({
    owner: ctx.walletAddr,
    marketMeta: ctx.marketMeta,
    collateralMint: GMTRADE_USDC_MINT,
    nonce32: ctx.random(32),
    orderParams: {
      kind: params.kind,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: params.sizeUsdE20,
      isLong: ctx.isLong,
      isCollateralLong: ctx.isCollateralLong,
      minOutput: 0n,
      triggerPrice: trig,
      acceptablePrice: acc,
      shouldUnwrapNativeToken: false,
    },
    needsPrepareUser: params.needsPrepareUser,
    needsPreparePosition: false,
  });
}

export async function buildGmtradeCloseOrTpsl(params: {
  readonly ctx: GmtradeTriggerContext;
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly markPriceUsd: string;
  readonly existing: GmtradePositionState;
  readonly needsPrepareUser: boolean;
  readonly nonce32: Uint8Array;
}): Promise<{ venueIxs: readonly Ix[]; review: PerpsOrderReview }> {
  const { ctx, req, symbolUpper, markPriceUsd, existing, needsPrepareUser, nonce32 } = params;
  const side = req.side ?? existing.side;

  if (req.action === "tpsl") {
    const tp = req.takeProfitPriceUsd?.trim() || null;
    const sl = req.stopLossPriceUsd?.trim() || null;
    if (tp === null && sl === null) {
      throw new ApiError("bad_request", "tpsl requires takeProfitPriceUsd or stopLossPriceUsd");
    }
    const venueIxs: Ix[] = [];
    if (tp !== null) {
      venueIxs.push(
        ...(await buildGmtradeTriggerDecreaseIxs(ctx, {
          kind: GMTRADE_ORDER_KIND_LIMIT_DECREASE,
          triggerPriceUsd: tp,
          sizeUsdE20: existing.sizeInUsdE20,
          needsPrepareUser,
        })),
      );
    }
    if (sl !== null) {
      venueIxs.push(
        ...(await buildGmtradeTriggerDecreaseIxs(ctx, {
          kind: GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
          triggerPriceUsd: sl,
          sizeUsdE20: existing.sizeInUsdE20,
          needsPrepareUser: needsPrepareUser && tp === null,
        })),
      );
    }
    return {
      venueIxs,
      review: {
        venue: "gmtrade",
        action: "tpsl",
        symbol: symbolUpper,
        side,
        takeProfitPriceUsd: tp,
        stopLossPriceUsd: sl,
        collateralUsd: null,
        sizeUsd: null,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: markPriceUsd,
        estFeeUsd: null,
        estLiquidationPriceUsd: null,
        summary: `Set GMTrade ${symbolUpper} TP/SL`,
      },
    };
  }

  const ratioBps = BigInt(req.closeRatioBps ?? 10_000);
  const closeSizeE20 =
    ratioBps >= 10_000n ? existing.sizeInUsdE20 : (existing.sizeInUsdE20 * ratioBps) / 10_000n;
  const acceptablePrice = computeGmtradeAcceptablePrice(
    markPriceUsd,
    ctx.indexDecimals,
    !ctx.isLong,
  );
  if (acceptablePrice === null || closeSizeE20 <= 0n) {
    throw new ApiError("upstream_unavailable", "Invalid GMTrade close price or size");
  }

  const venueIxs = await buildGmtradeMarketOrderIxs({
    owner: ctx.walletAddr,
    marketMeta: ctx.marketMeta,
    collateralMint: GMTRADE_USDC_MINT,
    nonce32,
    orderParams: {
      kind: GMTRADE_ORDER_KIND_MARKET_DECREASE,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: closeSizeE20,
      isLong: ctx.isLong,
      isCollateralLong: ctx.isCollateralLong,
      minOutput: 0n,
      acceptablePrice,
      shouldUnwrapNativeToken: false,
    },
    needsPrepareUser,
    needsPreparePosition: false,
  });

  const pctLabel = ratioBps < 10_000n ? ` (${Number(ratioBps) / 100}%)` : "";
  return {
    venueIxs,
    review: {
      venue: "gmtrade",
      action: "close",
      symbol: symbolUpper,
      side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: null,
      leverage: null,
      entryPriceUsd: markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close GMTrade ${side} ${symbolUpper}${pctLabel}`,
    },
  };
}
