/**
 * Pure Limit-price and Take-Profit / Stop-Loss validation and PnL / R:R estimation
 * for perpetual orders. All arithmetic uses scaled bigint (1e6 USD / 1e18 price) and
 * fails closed when TP/SL levels are inverted or worse than estimated liquidation.
 */
import { parseDecimal, priceE18FromDecimal, toDecimalString } from "@upb/core/decimal";
import type { PerpsSide } from "./types";

export type PerpsOrderType = "market" | "limit";
export type PerpsTimeInForce = "GTC" | "IOC" | "ALO";

export interface LimitTpslInput {
  readonly side: PerpsSide;
  readonly orderType: PerpsOrderType;
  readonly markPriceUsd: string;
  readonly entryPriceUsd: string;
  readonly estLiquidationPriceUsd: string;
  readonly sizeUsd: string;
  readonly limitPriceUsd?: string | undefined;
  readonly takeProfitPriceUsd?: string | undefined;
  readonly stopLossPriceUsd?: string | undefined;
}

export interface LimitTpslResult {
  readonly ok: true;
  readonly effectiveEntryPriceUsd: string;
  readonly limitPriceUsd: string | null;
  readonly takeProfitPriceUsd: string | null;
  readonly stopLossPriceUsd: string | null;
  readonly estTakeProfitUsd: string | null;
  readonly estStopLossUsd: string | null;
  readonly riskRewardRatio: string | null;
}

export interface LimitTpslError {
  readonly ok: false;
  readonly code: "invalid_limit_price" | "invalid_take_profit" | "invalid_stop_loss";
  readonly reason: string;
}

const USD_SCALE = 6;
const PRICE_SCALE = 18;

function fail(code: LimitTpslError["code"], reason: string): LimitTpslError {
  return { ok: false, code, reason };
}

function parsePriceStrict(raw: string | undefined): { value: bigint; text: string } | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = priceE18FromDecimal(trimmed);
  if (!parsed.ok || parsed.value <= 0n) return null;
  return { value: parsed.value, text: trimmed };
}

function pnlUsdE6(side: PerpsSide, sizeE6: bigint, entryE18: bigint, targetE18: bigint): bigint {
  if (entryE18 <= 0n || sizeE6 <= 0n) return 0n;
  const diff = side === "long" ? targetE18 - entryE18 : entryE18 - targetE18;
  return (sizeE6 * diff) / entryE18;
}

function formatSignedUsd(e6: bigint): string {
  if (e6 < 0n) return `-${toDecimalString(-e6, USD_SCALE)}`;
  return toDecimalString(e6, USD_SCALE);
}

/**
 * Validates optional Limit price, Take Profit, and Stop Loss levels against mark, entry,
 * and estimated liquidation prices. Returns exact bigint-derived PnL and R:R estimates.
 */
export function validateLimitAndTpsl(input: LimitTpslInput): LimitTpslResult | LimitTpslError {
  const mark = parsePriceStrict(input.markPriceUsd);
  const marketEntry = parsePriceStrict(input.entryPriceUsd);
  const liq = parseDecimal(input.estLiquidationPriceUsd.trim(), PRICE_SCALE, "truncate");
  const size = parseDecimal(input.sizeUsd.trim(), USD_SCALE, "truncate");
  if (mark === null || marketEntry === null || !liq.ok || !size.ok || size.value <= 0n) {
    return fail("invalid_limit_price", "Market reference price is unavailable");
  }

  let refEntryE18 = marketEntry.value;
  let limitText: string | null = null;

  if (input.orderType === "limit") {
    const parsedLimit = parsePriceStrict(input.limitPriceUsd);
    if (parsedLimit === null) {
      return fail("invalid_limit_price", "Limit order requires a positive limit price");
    }
    // Sanity band: reject accidental 10x fat-finger limit prices (> 5x or < 0.2x mark).
    if (parsedLimit.value > mark.value * 5n || parsedLimit.value * 5n < mark.value) {
      return fail(
        "invalid_limit_price",
        "Limit price is outside allowed 0.2x–5x mark price safety band",
      );
    }
    refEntryE18 = parsedLimit.value;
    limitText = parsedLimit.text;
  }

  let tpText: string | null = null;
  let tpPnlE6: bigint | null = null;
  if (input.takeProfitPriceUsd !== undefined && input.takeProfitPriceUsd.trim() !== "") {
    const parsedTp = parsePriceStrict(input.takeProfitPriceUsd);
    if (parsedTp === null) {
      return fail("invalid_take_profit", "Take profit must be a positive USD price");
    }
    const validTp =
      input.side === "long" ? parsedTp.value > refEntryE18 : parsedTp.value < refEntryE18;
    if (!validTp) {
      return fail(
        "invalid_take_profit",
        input.side === "long"
          ? "Take profit must be above entry price for a long"
          : "Take profit must be below entry price for a short",
      );
    }
    tpText = parsedTp.text;
    tpPnlE6 = pnlUsdE6(input.side, size.value, refEntryE18, parsedTp.value);
  }

  let slText: string | null = null;
  let slPnlE6: bigint | null = null;
  if (input.stopLossPriceUsd !== undefined && input.stopLossPriceUsd.trim() !== "") {
    const parsedSl = parsePriceStrict(input.stopLossPriceUsd);
    if (parsedSl === null) {
      return fail("invalid_stop_loss", "Stop loss must be a positive USD price");
    }
    const validDirection =
      input.side === "long" ? parsedSl.value < refEntryE18 : parsedSl.value > refEntryE18;
    if (!validDirection) {
      return fail(
        "invalid_stop_loss",
        input.side === "long"
          ? "Stop loss must be below entry price for a long"
          : "Stop loss must be above entry price for a short",
      );
    }
    if (liq.value > 0n) {
      const saferThanLiq =
        input.side === "long" ? parsedSl.value > liq.value : parsedSl.value < liq.value;
      if (!saferThanLiq) {
        return fail(
          "invalid_stop_loss",
          input.side === "long"
            ? "Stop loss must be above estimated liquidation price"
            : "Stop loss must be below estimated liquidation price",
        );
      }
    }
    slText = parsedSl.text;
    slPnlE6 = pnlUsdE6(input.side, size.value, refEntryE18, parsedSl.value);
  }

  let riskRewardRatio: string | null = null;
  if (tpPnlE6 !== null && slPnlE6 !== null && tpPnlE6 > 0n && slPnlE6 < 0n) {
    const loss = -slPnlE6;
    const ratioE2 = (tpPnlE6 * 100n) / loss;
    riskRewardRatio = toDecimalString(ratioE2, 2);
  }

  return {
    ok: true,
    effectiveEntryPriceUsd: limitText ?? input.entryPriceUsd,
    limitPriceUsd: limitText,
    takeProfitPriceUsd: tpText,
    stopLossPriceUsd: slText,
    estTakeProfitUsd: tpPnlE6 === null ? null : formatSignedUsd(tpPnlE6),
    estStopLossUsd: slPnlE6 === null ? null : formatSignedUsd(slPnlE6),
    riskRewardRatio,
  };
}
