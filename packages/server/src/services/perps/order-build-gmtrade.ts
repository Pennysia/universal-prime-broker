/**
 * GMTrade (GMX-Solana) on-chain Solana instruction builder for `open` (`MarketIncrease` /
 * `LimitIncrease` + optional native TP/SL), `close` (full or partial `MarketDecrease`),
 * and `tpsl` (`LimitDecrease` / `StopLossDecrease`).
 */
import { parseDecimal } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { buildGmtradeMarketOrderIxs } from "@upb/solana/perps/gmtrade";
import {
  decodeGmtradeMarketMeta,
  decodeGmtradePosition,
  deriveGmtradeMarketAddress,
  deriveGmtradePositionAddress,
  deriveGmtradeUserAddress,
  GMSOL_DEFAULT_STORE,
  GMSOL_STORE_PROGRAM_ID,
  GMTRADE_MARKET_DECIMALS,
  GMTRADE_MIN_EXECUTION_LAMPORTS,
  GMTRADE_ORDER_KIND_LIMIT_DECREASE,
  GMTRADE_ORDER_KIND_LIMIT_INCREASE,
  GMTRADE_ORDER_KIND_MARKET_INCREASE,
  GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
  GMTRADE_USDC_MINT,
} from "@upb/solana/perps/gmtrade-state";
import type { Address, Ix, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import {
  buildGmtradeCloseOrTpsl,
  buildGmtradeTriggerDecreaseIxs,
  computeGmtradeAcceptablePrice,
  parseGmtradeUnitPrice,
} from "./order-build-gmtrade-tpsl";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";
import { validateLimitAndTpsl } from "./tpsl-guardrails";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const SPL_MINT_DECIMALS_OFFSET = 44;
const SPL_MINT_MIN_BYTES = 45;

function parseUsdRaw(text: string | undefined): bigint | null {
  if (text === undefined) return null;
  const res = parseDecimal(text.trim(), 6, "refuse");
  return res.ok && res.value > 0n ? res.value : null;
}

export async function buildGmtradeInstructions(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly walletAddr: Address;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly rpc?: Pick<Rpc, "getMultipleAccounts">;
  readonly random: RandomFn;
  readonly signal: AbortSignal;
}): Promise<{ venueIxs: readonly Ix[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, walletAddr, now, venues, config, rpc, random, signal } = params;
  if (rpc === undefined) {
    throw new ApiError("upstream_unavailable", "Solana RPC unavailable for GMTrade order build");
  }
  if (req.side === undefined) {
    throw new ApiError("bad_request", `GMTrade ${req.action} requires side`);
  }

  const venueRes = await venues.fetchVenue("gmtrade", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "GMTrade markets unavailable");
  const live = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (live === undefined || live.marketTokenMint === undefined) {
    throw new ApiError("not_found", `GMTrade does not list executable market ${symbolUpper}`);
  }

  const marketTokenMint = live.marketTokenMint as Address;
  const isLong = req.side === "long";
  const [marketPda, userPda, positionPda] = await Promise.all([
    deriveGmtradeMarketAddress(marketTokenMint),
    deriveGmtradeUserAddress(walletAddr),
    deriveGmtradePositionAddress(walletAddr, marketTokenMint, GMTRADE_USDC_MINT, isLong),
  ]);

  const accounts = await rpc.getMultipleAccounts([marketPda, userPda, positionPda]);
  const marketAcc = accounts[0] ?? null;
  const userAcc = accounts[1] ?? null;
  const posAcc = accounts[2] ?? null;

  if (marketAcc === null || marketAcc.owner !== GMSOL_STORE_PROGRAM_ID) {
    throw new ApiError(
      "upstream_unavailable",
      `GMTrade market ${symbolUpper} not initialized on-chain`,
    );
  }
  const marketMeta = decodeGmtradeMarketMeta(marketAcc.data);
  if (
    marketMeta === null ||
    marketMeta.marketTokenMint !== marketTokenMint ||
    marketMeta.store !== GMSOL_DEFAULT_STORE
  ) {
    throw new ApiError("upstream_unavailable", "GMTrade market metadata mismatch");
  }

  const isCollateralLong = marketMeta.longTokenMint === GMTRADE_USDC_MINT;
  if (!isCollateralLong && marketMeta.shortTokenMint !== GMTRADE_USDC_MINT) {
    throw new ApiError("policy_refused", `GMTrade ${symbolUpper} does not accept USDC collateral`);
  }

  const [indexMintAcc] = await rpc.getMultipleAccounts([marketMeta.indexTokenMint]);
  if (indexMintAcc == null || indexMintAcc.data.length < SPL_MINT_MIN_BYTES) {
    throw new ApiError("upstream_unavailable", "GMTrade index mint decimals unavailable");
  }
  const indexDecimals = indexMintAcc.data[SPL_MINT_DECIMALS_OFFSET] ?? 9;
  const nonce32 = random(32);
  const ctx = { walletAddr, marketMeta, indexDecimals, isLong, isCollateralLong, random };

  if (req.action === "open") {
    if (req.collateralUsd === undefined || req.leverage === undefined) {
      throw new ApiError("bad_request", "open requires side, collateralUsd, and leverage");
    }
    const checked = validatePerpsOrder(
      {
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: req.collateralUsd,
        leverage: req.leverage,
        venue: "gmtrade",
      },
      live,
      config,
      now,
    );
    if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });

    const orderType = req.orderType ?? "market";
    const tpsl = validateLimitAndTpsl({
      side: req.side,
      orderType,
      markPriceUsd: live.markPriceUsd,
      entryPriceUsd: checked.preview.entryPriceUsd,
      estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
      sizeUsd: checked.preview.sizeUsd,
      limitPriceUsd: req.limitPriceUsd,
      takeProfitPriceUsd: req.takeProfitPriceUsd,
      stopLossPriceUsd: req.stopLossPriceUsd,
    });
    if (!tpsl.ok) throw new ApiError("bad_request", tpsl.reason, { code: tpsl.code });

    const sizeUsdE20 = parseDecimal(checked.preview.sizeUsd, GMTRADE_MARKET_DECIMALS, "truncate");
    const collateralRaw = parseUsdRaw(checked.preview.collateralUsd);
    const isLimit = orderType === "limit" && tpsl.limitPriceUsd !== null;
    const triggerPrice = isLimit ? parseGmtradeUnitPrice(tpsl.limitPriceUsd, indexDecimals) : null;
    const acceptablePrice = computeGmtradeAcceptablePrice(
      tpsl.limitPriceUsd ?? live.markPriceUsd,
      indexDecimals,
      isLong,
    );
    if (
      !sizeUsdE20.ok ||
      sizeUsdE20.value <= 0n ||
      collateralRaw === null ||
      acceptablePrice === null ||
      (isLimit && triggerPrice === null)
    ) {
      throw new ApiError("bad_request", "Invalid GMTrade order amounts");
    }

    const baseIxs = await buildGmtradeMarketOrderIxs({
      owner: walletAddr,
      marketMeta,
      collateralMint: GMTRADE_USDC_MINT,
      nonce32,
      orderParams: {
        kind: isLimit ? GMTRADE_ORDER_KIND_LIMIT_INCREASE : GMTRADE_ORDER_KIND_MARKET_INCREASE,
        decreaseSwapType: null,
        executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
        initialCollateralDeltaAmount: collateralRaw,
        sizeDeltaValueE20: sizeUsdE20.value,
        isLong,
        isCollateralLong,
        minOutput: 0n,
        triggerPrice,
        acceptablePrice,
        shouldUnwrapNativeToken: false,
      },
      needsPrepareUser: userAcc === null,
      needsPreparePosition: posAcc === null,
    });

    const venueIxs: Ix[] = [...baseIxs];
    if (tpsl.takeProfitPriceUsd !== null) {
      venueIxs.push(
        ...(await buildGmtradeTriggerDecreaseIxs(ctx, {
          kind: GMTRADE_ORDER_KIND_LIMIT_DECREASE,
          triggerPriceUsd: tpsl.takeProfitPriceUsd,
          sizeUsdE20: sizeUsdE20.value,
          needsPrepareUser: false,
        })),
      );
    }
    if (tpsl.stopLossPriceUsd !== null) {
      venueIxs.push(
        ...(await buildGmtradeTriggerDecreaseIxs(ctx, {
          kind: GMTRADE_ORDER_KIND_STOP_LOSS_DECREASE,
          triggerPriceUsd: tpsl.stopLossPriceUsd,
          sizeUsdE20: sizeUsdE20.value,
          needsPrepareUser: false,
        })),
      );
    }

    return {
      venueIxs,
      review: {
        venue: "gmtrade",
        action: "open",
        symbol: symbolUpper,
        side: req.side,
        orderType,
        limitPriceUsd: tpsl.limitPriceUsd,
        takeProfitPriceUsd: tpsl.takeProfitPriceUsd,
        stopLossPriceUsd: tpsl.stopLossPriceUsd,
        estTakeProfitUsd: tpsl.estTakeProfitUsd,
        estStopLossUsd: tpsl.estStopLossUsd,
        riskRewardRatio: tpsl.riskRewardRatio,
        collateralUsd: checked.preview.collateralUsd,
        sizeUsd: checked.preview.sizeUsd,
        sizeBase: null,
        leverage: req.leverage,
        entryPriceUsd: tpsl.effectiveEntryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: isLimit
          ? `GMTrade Limit ${req.side} ${symbolUpper} ${req.leverage}x @ $${tpsl.limitPriceUsd}`
          : `GMTrade ${req.side} ${symbolUpper} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  const existing = posAcc !== null ? decodeGmtradePosition(posAcc.data) : null;
  if (existing === null || existing.sizeInUsdE20 <= 0n) {
    throw new ApiError("not_found", `No open GMTrade ${req.side} ${symbolUpper} position found`);
  }
  return buildGmtradeCloseOrTpsl({
    ctx,
    req,
    symbolUpper,
    markPriceUsd: live.markPriceUsd,
    existing,
    needsPrepareUser: userAcc === null,
    nonce32,
  });
}
