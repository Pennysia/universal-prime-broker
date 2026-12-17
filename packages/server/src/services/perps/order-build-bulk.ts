/**
 * Bulk.trade off-chain signing message builder for `open` and `close` market orders.
 * Produces canonical `bulk-keychain` Base58 wallet-signing bytes (`x-bulk-sig-mode: base58`)
 * stored verbatim in the order ticket so submit verifies exact bytes (Rule 4).
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import { BULK_DOMAIN_MAINNET, buildBulkMarketOrder } from "@upb/solana/perps/bulk";
import { buildBulkCancelOrder, buildBulkLimitOrder } from "@upb/solana/perps/bulk-orders";
import type { Address } from "@upb/solana/types";
import type { RandomFn } from "../../module";
import { bulkBookSymbol } from "./adapters/bulk";
import { validatePerpsOrder } from "./guardrails";
import type {
  PerpsOrderBuildRequest,
  PerpsOrderReview,
  StoredSignableMessage,
} from "./order-types";
import { validateLimitAndTpsl } from "./tpsl-guardrails";
import type { PerpsGuardrailConfig } from "./types";
import type { PerpsVenueRegistry } from "./venues";

const DEFAULT_BULK_SLIPPAGE_BPS = "100"; // 1% adverse execution cap

function randomSubMsNanos(random: RandomFn): bigint {
  const bytes = random(4);
  const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  return BigInt(raw % 1_000_000);
}

/** Quantizes USD notional / mark price down to an exact integer multiple of Bulk's `sizeIncrement`. */
export function quantizeBulkBase(
  sizeE6: bigint,
  markE6: bigint,
  lotSize: string | null | undefined,
): string | null {
  if (sizeE6 <= 0n || markE6 <= 0n) return null;
  if (lotSize != null && lotSize.trim() !== "") {
    const lotE8 = parseDecimal(lotSize.trim(), 8, "truncate");
    if (lotE8.ok && lotE8.value > 0n) {
      const rawE8 = (sizeE6 * 100_000_000n) / markE6;
      const lots = rawE8 / lotE8.value;
      if (lots <= 0n) return null;
      return toDecimalString(lots * lotE8.value, 8);
    }
  }
  const baseE4 = (sizeE6 * 10_000n) / markE6;
  return baseE4 > 0n ? toDecimalString(baseE4, 4) : null;
}

export async function buildBulkMessages(params: {
  readonly req: PerpsOrderBuildRequest;
  readonly symbolUpper: string;
  readonly now: UnixMs;
  readonly venues: PerpsVenueRegistry;
  readonly config: PerpsGuardrailConfig;
  readonly random: RandomFn;
  readonly signal: AbortSignal;
}): Promise<{ messages: StoredSignableMessage[]; review: PerpsOrderReview }> {
  const { req, symbolUpper, now, venues, config, random, signal } = params;
  const venueRes = await venues.fetchVenue("bulk", signal);
  if (!venueRes.ok) throw new ApiError("upstream_unavailable", "Bulk markets unavailable");
  const market = venueRes.markets.find((m) => m.symbol === symbolUpper);
  if (market === undefined) {
    throw new ApiError("not_found", `Bulk market ${symbolUpper} not found`);
  }

  const bulkSymbol = bulkBookSymbol(symbolUpper);
  const walletAddr = req.wallet as Address;
  const nonce = BigInt(now) * 1_000_000n + randomSubMsNanos(random);

  if (req.action === "cancel") {
    const oid = req.venueOrderId?.trim();
    if (!oid) throw new ApiError("bad_request", "cancel requires venueOrderId");
    const prepared = buildBulkCancelOrder({
      symbol: bulkSymbol,
      oid,
      nonce,
      account: walletAddr,
      domain: BULK_DOMAIN_MAINNET,
    });
    if (prepared === null) throw new ApiError("bad_request", "Cannot encode Bulk cancel order");
    return {
      messages: [
        {
          id: "m1",
          type: "bulk_cancel_order",
          signingBytes: prepared.base58SigningBytes,
          signingBytesB64: Buffer.from(prepared.base58SigningBytes).toString("base64"),
          summary: `Cancel Bulk ${bulkSymbol} order`,
          endpoint: "/order",
          bulkBody: { wireAction: prepared.wireAction, nonceStr: prepared.nonceStr },
          sigMode: "base58",
        },
      ],
      review: {
        venue: "bulk",
        action: "cancel",
        symbol: symbolUpper,
        side: null,
        collateralUsd: null,
        sizeUsd: null,
        sizeBase: null,
        leverage: null,
        entryPriceUsd: null,
        estFeeUsd: "0",
        estLiquidationPriceUsd: null,
        summary: `Cancel Bulk ${bulkSymbol} order`,
      },
    };
  }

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
        venue: "bulk",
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
    if (tpsl.takeProfitPriceUsd !== null || tpsl.stopLossPriceUsd !== null) {
      throw new ApiError(
        "policy_refused",
        "Bulk supports Market and Limit orders; switch to Pacifica or GMTrade for native TP/SL",
        { code: "tpsl_unsupported_on_venue" },
      );
    }

    const sizeE6 = parseDecimal(checked.preview.sizeUsd, 6, "truncate");
    const refPxE6 = parseDecimal(tpsl.limitPriceUsd ?? market.markPriceUsd, 6, "truncate");
    if (!sizeE6.ok || !refPxE6.ok || refPxE6.value <= 0n) {
      throw new ApiError("upstream_unavailable", "Invalid Bulk price");
    }
    const quantized = quantizeBulkBase(sizeE6.value, refPxE6.value, market.lotSize);
    const sizeBase = req.sizeBase?.trim() || quantized;
    if (sizeBase === null) {
      throw new ApiError("bad_request", `Order size is below Bulk lot size for ${bulkSymbol}`);
    }

    const isLimit = orderType === "limit" && tpsl.limitPriceUsd !== null;
    const prepared = isLimit
      ? buildBulkLimitOrder({
          symbol: bulkSymbol,
          isBuy: req.side === "long",
          price: tpsl.limitPriceUsd,
          size: sizeBase,
          tif: req.tif ?? "GTC",
          reduceOnly: false,
          isolated: false,
          nonce,
          account: walletAddr,
          domain: BULK_DOMAIN_MAINNET,
        })
      : buildBulkMarketOrder({
          symbol: bulkSymbol,
          isBuy: req.side === "long",
          size: sizeBase,
          reduceOnly: false,
          isolated: false,
          slippageBps: DEFAULT_BULK_SLIPPAGE_BPS,
          nonce,
          account: walletAddr,
          domain: BULK_DOMAIN_MAINNET,
        });
    if (prepared === null) throw new ApiError("bad_request", "Cannot encode Bulk order");

    const msg: StoredSignableMessage = {
      id: "m1",
      type: isLimit ? "bulk_limit_order" : "bulk_market_order",
      signingBytes: prepared.base58SigningBytes,
      signingBytesB64: Buffer.from(prepared.base58SigningBytes).toString("base64"),
      summary: isLimit
        ? `Limit ${req.side} ${sizeBase} ${bulkSymbol} @ $${tpsl.limitPriceUsd}`
        : `Open ${req.side} ${sizeBase} ${bulkSymbol} (~$${checked.preview.sizeUsd})`,
      endpoint: "/order",
      bulkBody: { wireAction: prepared.wireAction, nonceStr: prepared.nonceStr },
      sigMode: "base58",
    };
    return {
      messages: [msg],
      review: {
        venue: "bulk",
        action: "open",
        symbol: symbolUpper,
        side: req.side,
        orderType,
        limitPriceUsd: tpsl.limitPriceUsd,
        collateralUsd: checked.preview.collateralUsd,
        sizeUsd: checked.preview.sizeUsd,
        sizeBase,
        leverage: req.leverage,
        entryPriceUsd: tpsl.effectiveEntryPriceUsd,
        estFeeUsd: checked.preview.estFeeUsd,
        estLiquidationPriceUsd: checked.preview.estLiquidationPriceUsd,
        summary: isLimit
          ? `Bulk Limit ${req.side} ${bulkSymbol} ${req.leverage}x @ $${tpsl.limitPriceUsd}`
          : `Bulk ${req.side} ${bulkSymbol} ${req.leverage}x ($${checked.preview.sizeUsd})`,
      },
    };
  }

  if (req.side === undefined || !req.sizeBase?.trim()) {
    throw new ApiError("bad_request", "close requires side and sizeBase");
  }
  const sizeBase = req.sizeBase.trim();
  const prepared = buildBulkMarketOrder({
    symbol: bulkSymbol,
    isBuy: req.side === "short", // closing a short buys; closing a long sells
    size: sizeBase,
    reduceOnly: true,
    isolated: req.isolated ?? false,
    slippageBps: DEFAULT_BULK_SLIPPAGE_BPS,
    nonce,
    account: walletAddr,
    domain: BULK_DOMAIN_MAINNET,
  });
  if (prepared === null) throw new ApiError("bad_request", "Cannot encode Bulk close order");

  const msg: StoredSignableMessage = {
    id: "m1",
    type: "bulk_market_order",
    signingBytes: prepared.base58SigningBytes,
    signingBytesB64: Buffer.from(prepared.base58SigningBytes).toString("base64"),
    summary: `Close ${req.side} ${sizeBase} ${bulkSymbol} (reduce-only)`,
    endpoint: "/order",
    bulkBody: { wireAction: prepared.wireAction, nonceStr: prepared.nonceStr },
    sigMode: "base58",
  };
  return {
    messages: [msg],
    review: {
      venue: "bulk",
      action: "close",
      symbol: symbolUpper,
      side: req.side,
      collateralUsd: null,
      sizeUsd: null,
      sizeBase,
      leverage: null,
      entryPriceUsd: market.markPriceUsd,
      estFeeUsd: null,
      estLiquidationPriceUsd: null,
      summary: `Close Bulk ${req.side} ${sizeBase} ${bulkSymbol}`,
    },
  };
}
