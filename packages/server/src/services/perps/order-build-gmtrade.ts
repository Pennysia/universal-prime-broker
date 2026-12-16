/**
 * GMTrade (GMX-Solana) on-chain Solana instruction builder for `open` (`MarketIncrease`)
 * and `close` (`MarketDecrease`). Reads live `Market`, `User`, `Position`, and index-mint
 * decimals from Solana RPC, failing closed on missing accounts or non-USDC markets.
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
  GMTRADE_ORDER_KIND_MARKET_DECREASE,
  GMTRADE_ORDER_KIND_MARKET_INCREASE,
  GMTRADE_SWAP_TYPE_NO_SWAP,
  GMTRADE_USDC_MINT,
} from "@upb/solana/perps/gmtrade-state";
import type { Address, Ix, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const SPL_MINT_DECIMALS_OFFSET = 44;
const SPL_MINT_MIN_BYTES = 45;

function parseUsdRaw(text: string | undefined): bigint | null {
  if (text === undefined) return null;
  const res = parseDecimal(text.trim(), 6, "refuse");
  return res.ok && res.value > 0n ? res.value : null;
}

/** Scales USD price string to GMTrade unit-price (`u128` at `20 - indexTokenDecimals`) with ±1% slip. */
function computeAcceptableUnitPrice(
  markPriceUsd: string,
  indexTokenDecimals: number,
  slipUp: boolean,
): bigint | null {
  const unitScale = GMTRADE_MARKET_DECIMALS - indexTokenDecimals;
  if (unitScale < 0 || unitScale > 20) return null;
  const parsed = parseDecimal(markPriceUsd.trim(), unitScale, "truncate");
  if (!parsed.ok || parsed.value <= 0n) return null;
  return slipUp ? (parsed.value * 101n) / 100n : (parsed.value * 99n) / 100n;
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

    const sizeUsdE20 = parseDecimal(checked.preview.sizeUsd, GMTRADE_MARKET_DECIMALS, "truncate");
    const collateralRaw = parseUsdRaw(checked.preview.collateralUsd);
    const acceptablePrice = computeAcceptableUnitPrice(live.markPriceUsd, indexDecimals, isLong);
    if (
      !sizeUsdE20.ok ||
      sizeUsdE20.value <= 0n ||
      collateralRaw === null ||
      acceptablePrice === null
    ) {
      throw new ApiError("bad_request", "Invalid GMTrade order amounts");
    }

    const venueIxs = await buildGmtradeMarketOrderIxs({
      owner: walletAddr,
      marketMeta,
      collateralMint: GMTRADE_USDC_MINT,
      nonce32,
      orderParams: {
        kind: GMTRADE_ORDER_KIND_MARKET_INCREASE,
        decreaseSwapType: null,
        executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
        initialCollateralDeltaAmount: collateralRaw,
        sizeDeltaValueE20: sizeUsdE20.value,
        isLong,
        isCollateralLong,
        minOutput: 0n,
        acceptablePrice,
        shouldUnwrapNativeToken: false,
      },
      needsPrepareUser: userAcc === null,
      needsPreparePosition: posAcc === null,
    });

    return {
      venueIxs,
      review: {
        venue: "gmtrade",
        action: "open",
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: checked.preview.collateralUsd,
        sizeUsd: checked.preview.sizeUsd,
        sizeBase: null,
        leverage: req.leverage,
        entryPriceUsd: checked.preview.entryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: `GMTrade ${req.side} ${symbolUpper} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  // Close entire on-chain GMTrade position
  const existing = posAcc !== null ? decodeGmtradePosition(posAcc.data) : null;
  if (existing === null || existing.sizeInUsdE20 <= 0n) {
    throw new ApiError("not_found", `No open GMTrade ${req.side} ${symbolUpper} position found`);
  }
  const acceptablePrice = computeAcceptableUnitPrice(live.markPriceUsd, indexDecimals, !isLong);
  if (acceptablePrice === null) {
    throw new ApiError("upstream_unavailable", "Invalid GMTrade mark price");
  }

  const venueIxs = await buildGmtradeMarketOrderIxs({
    owner: walletAddr,
    marketMeta,
    collateralMint: GMTRADE_USDC_MINT,
    nonce32,
    orderParams: {
      kind: GMTRADE_ORDER_KIND_MARKET_DECREASE,
      decreaseSwapType: GMTRADE_SWAP_TYPE_NO_SWAP,
      executionLamports: GMTRADE_MIN_EXECUTION_LAMPORTS,
      // Full close: pass 0n so the keeper returns all net remaining collateral after PnL & fees.
      initialCollateralDeltaAmount: 0n,
      sizeDeltaValueE20: existing.sizeInUsdE20,
      isLong,
      isCollateralLong,
      minOutput: 0n,
      acceptablePrice,
      shouldUnwrapNativeToken: false,
    },
    needsPrepareUser: userAcc === null,
    needsPreparePosition: false,
  });

  return {
    venueIxs,
    review: {
      venue: "gmtrade",
      action: "close",
      symbol: symbolUpper,
      side: req.side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: null,
      leverage: null,
      entryPriceUsd: live.markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close GMTrade ${req.side} ${symbolUpper} position`,
    },
  };
}
