/**
 * Jupiter Perps on-chain instruction builder (`open` / `close` keeper market requests).
 * Reads on-chain Position PDA on long closes to set a conservative USDC `jupiterMinimumOut`
 * sandwich guard without trapping distressed positions.
 */
import { parseDecimal } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import {
  createDecreasePositionMarketRequestIx,
  createIncreasePositionMarketRequestIx,
  deriveJupiterPosition,
  JUPITER_USDC_MINT,
  jupiterPerpsMarket,
} from "@upb/solana/perps/jupiter-perps";
import {
  decodeJupiterPositionAccount,
  jupiterCloseMinOut,
} from "@upb/solana/perps/jupiter-position";
import { deriveAta } from "@upb/solana/tx/ata";
import { createAtaIdempotent } from "@upb/solana/tx/builders";
import type { Address, Ix, Rpc } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import type { PerpsOrderBuildRequest, PerpsOrderReview } from "./order-types";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

function randomU64(random: RandomFn): bigint {
  const bytes = random(8);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0, true);
}

function parseUsdRaw(text: string | undefined): bigint | null {
  if (text === undefined) return null;
  const res = parseDecimal(text.trim(), 6, "refuse");
  return res.ok && res.value > 0n ? res.value : null;
}

export async function buildJupiterPerpsInstructions(params: {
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
  const jupMarket = jupiterPerpsMarket(symbolUpper);
  if (jupMarket === null) {
    throw new ApiError("not_found", `Jupiter Perps does not list ${symbolUpper}`);
  }
  const venueRes = await venues.fetchVenue("jupiter_perps", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Jupiter Perps state unavailable");
  const live = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (live === undefined) {
    throw new ApiError("not_found", `Jupiter Perps ${symbolUpper} unavailable`);
  }
  const mark6 = parseDecimal(live.markPriceUsd, 6, "truncate");
  if (!mark6.ok || mark6.value <= 0n) {
    throw new ApiError("upstream_unavailable", "Bad mark price");
  }

  if (req.action === "open") {
    if (req.orderType === "limit") {
      throw new ApiError(
        "policy_refused",
        "Jupiter Perps executes Market keeper opens; switch to Pacifica, Bulk, or GMTrade for Limit orders",
        { code: "limit_unsupported_on_venue" },
      );
    }
    if (req.takeProfitPriceUsd || req.stopLossPriceUsd) {
      throw new ApiError(
        "policy_refused",
        "Jupiter Perps open requests do not bundle TP/SL; switch to Pacifica or GMTrade for native TP/SL",
        { code: "tpsl_unsupported_on_venue" },
      );
    }
    if (req.side === undefined || req.collateralUsd === undefined || req.leverage === undefined) {
      throw new ApiError("bad_request", "open requires side, collateralUsd, and leverage");
    }
    const checked = validatePerpsOrder(
      {
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: req.collateralUsd,
        leverage: req.leverage,
        venue: "jupiter_perps",
      },
      live,
      config,
      now,
    );
    if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });
    const sizeUsdDelta = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
    const collateralRaw = parseUsdRaw(checked.preview.collateralUsd);
    if (!sizeUsdDelta.ok || collateralRaw === null) {
      throw new ApiError("bad_request", "Bad amounts");
    }
    const priceSlippage =
      req.side === "long" ? (mark6.value * 101n) / 100n : (mark6.value * 99n) / 100n;
    const jupMinOut =
      req.side === "long"
        ? (collateralRaw * 10n ** BigInt(jupMarket.decimals) * 985n) / (priceSlippage * 1000n)
        : null;
    const { ix } = await createIncreasePositionMarketRequestIx({
      owner: walletAddr,
      market: jupMarket,
      side: req.side,
      sizeUsdDelta: sizeUsdDelta.value,
      collateralTokenDelta: collateralRaw,
      priceSlippage,
      jupiterMinimumOut: jupMinOut !== null && jupMinOut > 0n ? jupMinOut : null,
      counter: randomU64(random),
    });
    return {
      venueIxs: [ix],
      review: {
        venue: "jupiter_perps",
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
        summary: `Jupiter Perps ${req.side} ${symbolUpper} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  if (req.side === undefined) throw new ApiError("bad_request", "close requires side");
  const ratioBps = BigInt(req.closeRatioBps ?? 10_000);
  const priceSlippage =
    req.side === "long" ? (mark6.value * 99n) / 100n : (mark6.value * 101n) / 100n;
  let jupiterMinimumOut: bigint | null = null;
  let partialSizeUsd = 0n;
  let partialColUsd = 0n;
  if (rpc !== undefined && (req.side === "long" || ratioBps < 10_000n)) {
    const posPda = await deriveJupiterPosition(walletAddr, jupMarket, req.side);
    const [posAcc] = await rpc.getMultipleAccounts([posPda]).catch(() => [null]);
    const decoded = posAcc != null ? decodeJupiterPositionAccount(posAcc.data) : null;
    if (decoded !== null) {
      if (ratioBps < 10_000n) {
        partialSizeUsd = (decoded.sizeUsdE6 * ratioBps) / 10_000n;
        partialColUsd = (decoded.collateralUsdE6 * ratioBps) / 10_000n;
      }
      if (req.side === "long" && ratioBps >= 10_000n) {
        jupiterMinimumOut = jupiterCloseMinOut(
          decoded,
          priceSlippage,
          BigInt(Math.floor(now / 1000)),
        );
      }
    }
  }
  if (ratioBps < 10_000n && partialSizeUsd <= 0n) {
    throw new ApiError(
      "upstream_unavailable",
      "Unable to verify on-chain Jupiter Perps position size for partial close; refusing to upgrade to 100% close",
      { reason: "partial_close_position_unreadable" },
    );
  }
  const entirePosition = ratioBps >= 10_000n;
  const ownerUsdcAta = await deriveAta(walletAddr, JUPITER_USDC_MINT, TOKEN_PROGRAM);
  const { ix } = await createDecreasePositionMarketRequestIx({
    owner: walletAddr,
    market: jupMarket,
    side: req.side,
    priceSlippage,
    jupiterMinimumOut,
    counter: randomU64(random),
    entirePosition,
    ...(entirePosition ? {} : { sizeUsdDelta: partialSizeUsd, collateralUsdDelta: partialColUsd }),
  });
  return {
    venueIxs: [
      createAtaIdempotent({
        payer: walletAddr,
        ata: ownerUsdcAta,
        owner: walletAddr,
        mint: JUPITER_USDC_MINT,
        tokenProgram: TOKEN_PROGRAM,
      }),
      ix,
    ],
    review: {
      venue: "jupiter_perps",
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
      summary: `Close Jupiter Perps ${req.side} ${symbolUpper} position`,
    },
  };
}
