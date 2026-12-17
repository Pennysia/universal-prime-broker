/**
 * Pacifica off-chain signing message builder for `open` (market or limit + native TP/SL),
 * `close`, `withdraw`, `tpsl`, and `cancel`.
 * Produces canonical sorted-JSON signing bytes stored verbatim in the order ticket.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { pacificaSigningBytes } from "@upb/solana/perps/pacifica";
import type { RandomFn } from "../../module";
import { validatePerpsOrder } from "./guardrails";
import type {
  PerpsOrderBuildRequest,
  PerpsOrderReview,
  StoredSignableMessage,
} from "./order-types";
import {
  buildPacificaCancel,
  buildPacificaPositionTpsl,
  buildPacificaTpslFields,
  buildPacificaWithdraw,
  newPacificaUuidV4,
} from "./pacifica-extra";
import { validateLimitAndTpsl } from "./tpsl-guardrails";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const PACIFICA_EXPIRY_MS = 60_000;

/** Quantizes USD notional / price down to an exact integer multiple of `lotSize` (bigint). */
export function quantizePacificaBase(
  sizeE6: bigint,
  priceE6: bigint,
  lotSize: string | null | undefined,
): string | null {
  if (sizeE6 <= 0n || priceE6 <= 0n) return null;
  if (lotSize != null && lotSize.trim() !== "") {
    const lotE12 = parseDecimal(lotSize.trim(), 12, "truncate");
    if (lotE12.ok && lotE12.value > 0n) {
      const rawE12 = (sizeE6 * 1_000_000_000_000n) / priceE6;
      const lots = rawE12 / lotE12.value;
      if (lots <= 0n) return null;
      return toDecimalString(lots * lotE12.value, 12);
    }
  }
  const baseE4 = (sizeE6 * 10_000n) / priceE6;
  return baseE4 > 0n ? toDecimalString(baseE4, 4) : null;
}

export async function buildPacificaMessages(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly bookSymbol: string;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly random: RandomFn;
  readonly signal: AbortSignal;
}): Promise<{ messages: StoredSignableMessage[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, bookSymbol, now, venues, config, random, signal } = params;

  if (req.action === "withdraw") return buildPacificaWithdraw(req, now, random);
  if (req.action === "tpsl")
    return buildPacificaPositionTpsl({ req, symbolUpper, bookSymbol, now, random });
  if (req.action === "cancel") return buildPacificaCancel({ req, symbolUpper, bookSymbol, now });

  const venueRes = await venues.fetchVenue("pacifica", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Pacifica markets unavailable");
  const market = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (market === undefined) {
    throw new ApiError("not_found", `Pacifica market ${symbolUpper} not found`);
  }

  const messages: StoredSignableMessage[] = [];

  if (req.action === "open") {
    if (req.side === undefined || req.collateralUsd === undefined || req.leverage === undefined) {
      throw new ApiError("bad_request", "open requires side, collateralUsd, and leverage");
    }
    const checked = validatePerpsOrder(
      {
        symbol: symbolUpper,
        side: req.side,
        collateralUsd: req.collateralUsd,
        leverage: req.leverage,
        venue: "pacifica",
      },
      market,
      config,
      now,
    );
    if (!checked.ok) throw new ApiError("policy_refused", checked.reason, { code: checked.code });

    const orderType = req.orderType ?? "market";
    const tpsl = validateLimitAndTpsl({
      side: req.side,
      orderType,
      markPriceUsd: market.markPriceUsd,
      entryPriceUsd: checked.preview.entryPriceUsd,
      estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
      sizeUsd: checked.preview.sizeUsd,
      limitPriceUsd: req.limitPriceUsd,
      takeProfitPriceUsd: req.takeProfitPriceUsd,
      stopLossPriceUsd: req.stopLossPriceUsd,
    });
    if (!tpsl.ok) throw new ApiError("bad_request", tpsl.reason, { code: tpsl.code });

    const levPayload = {
      type: "update_leverage",
      timestamp: now,
      expiryWindow: PACIFICA_EXPIRY_MS,
      data: { symbol: bookSymbol, leverage: Math.round(req.leverage) },
    };
    const levBytes = pacificaSigningBytes(levPayload);
    if (levBytes === null) throw new ApiError("bad_request", "Cannot encode leverage message");
    messages.push({
      id: "m1",
      type: "update_leverage",
      signingBytes: levBytes,
      signingBytesB64: Buffer.from(levBytes).toString("base64"),
      summary: `Set ${bookSymbol} leverage to ${Math.round(req.leverage)}x`,
      endpoint: "/account/leverage",
      payload: levPayload,
    });

    const sizeE6 = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
    const refPxE6 = parseDecimal(tpsl.limitPriceUsd ?? market.markPriceUsd, 6, "truncate");
    if (!sizeE6.ok || !refPxE6.ok || refPxE6.value <= 0n) {
      throw new ApiError("upstream_unavailable", "Invalid market price");
    }
    const quantized = quantizePacificaBase(sizeE6.value, refPxE6.value, market.lotSize);
    const amount = req.sizeBase?.trim() || quantized;
    if (amount === null) {
      throw new ApiError("bad_request", `Order size is below Pacifica lot size for ${bookSymbol}`);
    }

    const tpslFields = buildPacificaTpslFields({
      takeProfitPriceUsd: tpsl.takeProfitPriceUsd,
      stopLossPriceUsd: tpsl.stopLossPriceUsd,
      random,
    });
    const isLimit = orderType === "limit" && tpsl.limitPriceUsd !== null;
    const ordType = isLimit ? "create_order" : "create_market_order";
    const endpoint = isLimit ? "/orders/create" : "/orders/create_market";
    const ordPayload = {
      type: ordType,
      timestamp: now + 1,
      expiryWindow: PACIFICA_EXPIRY_MS,
      data: {
        symbol: bookSymbol,
        amount,
        side: req.side === "long" ? "bid" : "ask",
        ...(isLimit
          ? { price: tpsl.limitPriceUsd, tif: req.tif ?? "GTC" }
          : { slippage_percent: "1" }),
        reduce_only: false,
        client_order_id: newPacificaUuidV4(random),
        ...tpslFields,
      },
    };
    const ordBytes = pacificaSigningBytes(ordPayload);
    if (ordBytes === null) throw new ApiError("bad_request", "Cannot encode order message");
    messages.push({
      id: "m2",
      type: ordType,
      signingBytes: ordBytes,
      signingBytesB64: Buffer.from(ordBytes).toString("base64"),
      summary: isLimit
        ? `Limit ${req.side} ${amount} ${bookSymbol} @ $${tpsl.limitPriceUsd}`
        : `Open ${req.side} ${amount} ${bookSymbol} (~$${checked.preview.sizeUsd})`,
      endpoint,
      payload: ordPayload,
    });
    return {
      messages,
      review: {
        venue: "pacifica",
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
        sizeBase: amount,
        leverage: req.leverage,
        entryPriceUsd: tpsl.effectiveEntryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: isLimit
          ? `Pacifica Limit ${req.side} ${bookSymbol} ${req.leverage}x @ $${tpsl.limitPriceUsd}`
          : `Pacifica ${req.side} ${bookSymbol} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  if (req.side === undefined || !req.sizeBase?.trim()) {
    throw new ApiError("bad_request", "close requires side and sizeBase");
  }
  const amount = req.sizeBase.trim();
  const closePayload = {
    type: "create_market_order",
    timestamp: now,
    expiryWindow: PACIFICA_EXPIRY_MS,
    data: {
      symbol: bookSymbol,
      amount,
      side: req.side === "long" ? "ask" : "bid",
      slippage_percent: "1",
      reduce_only: true,
      client_order_id: newPacificaUuidV4(random),
    },
  };
  const closeBytes = pacificaSigningBytes(closePayload);
  if (closeBytes === null) throw new ApiError("bad_request", "Cannot encode close message");
  messages.push({
    id: "m1",
    type: "create_market_order",
    signingBytes: closeBytes,
    signingBytesB64: Buffer.from(closeBytes).toString("base64"),
    summary: `Close ${req.side} ${amount} ${bookSymbol} (reduce-only)`,
    endpoint: "/orders/create_market",
    payload: closePayload,
  });
  return {
    messages,
    review: {
      venue: "pacifica",
      action: "close",
      symbol: symbolUpper,
      side: req.side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase: amount,
      leverage: null,
      entryPriceUsd: market.markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close Pacifica ${req.side} ${amount} ${bookSymbol}`,
    },
  };
}
