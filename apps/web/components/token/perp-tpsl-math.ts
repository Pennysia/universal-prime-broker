/**
 * Pure bigint client-side Limit / TP / SL validation, price nudging, and PnL / R:R preview
 * for the Perps Trade Box. Fixed-point bigint arithmetic throughout.
 */
import { parseDecimal, toDecimalString } from "@upb/core/decimal";
import type { PerpsVenueId } from "./provider-groups";

export type PerpOrderType = "market" | "limit";
export type PerpTimeInForce = "GTC" | "IOC" | "ALO";

export const PERP_LIMIT_VENUES = new Set<PerpsVenueId>(["pacifica", "bulk", "gmtrade"]);
export const PERP_TPSL_VENUES = new Set<PerpsVenueId>(["pacifica", "gmtrade"]);

const PRICE_SCALE = 18;
const USD_SCALE = 6;
const BPS_DENOM = 10_000n;

export function venueSupportsOrderMode(
  venue: PerpsVenueId,
  orderType: PerpOrderType,
  hasTpsl: boolean,
): boolean {
  if (orderType === "limit" && !PERP_LIMIT_VENUES.has(venue)) return false;
  if (hasTpsl && !PERP_TPSL_VENUES.has(venue)) return false;
  return true;
}

/** Formats a scaled 1e6 USD bigint as `$1,234.56` with sign prefix (`+$...` / `-$...`). */
function formatSignedUsdE6(val: bigint): string {
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const raw = toDecimalString(abs, USD_SCALE);
  const [whole = "0", frac = ""] = raw.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = frac.slice(0, 2).padEnd(2, "0");
  return `${neg ? "-" : "+"}$${grouped}.${cents}`;
}

/** Shifts a USD price decimal string by `deltaBps` (e.g. +500n = +5%, -50n = -0.5%) in pure bigint. */
export function nudgePriceByBps(priceUsd: string, deltaBps: bigint): string | null {
  const parsed = parseDecimal(priceUsd.trim(), PRICE_SCALE, "truncate");
  if (!parsed.ok || parsed.value <= 0n) return null;
  const next = (parsed.value * (BPS_DENOM + deltaBps)) / BPS_DENOM;
  if (next <= 0n) return null;
  const text = toDecimalString(next, PRICE_SCALE);
  const [whole = "0", frac = ""] = text.split(".");
  let decimals: number;
  if (whole !== "0") {
    decimals = whole.length >= 4 ? 2 : whole.length >= 2 ? 3 : 4;
  } else {
    // Preserve 4 significant digits after leading zeros for sub-$1 / meme tokens (e.g. $0.0000215).
    const firstNonZero = frac.search(/[1-9]/);
    decimals = firstNonZero === -1 ? 4 : Math.min(PRICE_SCALE, Math.max(4, firstNonZero + 4));
  }
  const trimmedFrac = frac.slice(0, decimals).replace(/0+$/, "");
  return trimmedFrac.length > 0 ? `${whole}.${trimmedFrac}` : whole;
}

export interface ClientTpslSummary {
  readonly error: string | null;
  readonly estTpUsd: string | null;
  readonly estSlUsd: string | null;
  readonly riskReward: string | null;
}

export function computeClientTpsl(params: {
  readonly side: "buy" | "sell";
  readonly orderType: PerpOrderType;
  readonly entryPriceUsd: string | null;
  readonly estLiquidationPriceUsd: string | null;
  readonly sizeUsd: string | null;
  readonly limitPriceUsd: string;
  readonly takeProfitPriceUsd: string;
  readonly stopLossPriceUsd: string;
}): ClientTpslSummary {
  const isLong = params.side === "buy";
  const baseEntry =
    params.entryPriceUsd !== null
      ? parseDecimal(params.entryPriceUsd.trim(), PRICE_SCALE, "truncate")
      : null;
  const size =
    params.sizeUsd !== null ? parseDecimal(params.sizeUsd.trim(), USD_SCALE, "truncate") : null;
  const liq =
    params.estLiquidationPriceUsd !== null
      ? parseDecimal(params.estLiquidationPriceUsd.trim(), PRICE_SCALE, "truncate")
      : null;

  let refEntryE18 = baseEntry?.ok && baseEntry.value > 0n ? baseEntry.value : null;

  if (params.orderType === "limit") {
    const rawLim = params.limitPriceUsd.trim();
    if (rawLim === "") {
      return { error: "Enter a limit price", estTpUsd: null, estSlUsd: null, riskReward: null };
    }
    const parsedLim = parseDecimal(rawLim, PRICE_SCALE, "refuse");
    if (!parsedLim.ok || parsedLim.value <= 0n) {
      return {
        error: "Limit price must be a positive USD price",
        estTpUsd: null,
        estSlUsd: null,
        riskReward: null,
      };
    }
    if (
      refEntryE18 !== null &&
      (parsedLim.value > refEntryE18 * 5n || parsedLim.value * 5n < refEntryE18)
    ) {
      return {
        error: "Limit price outside 0.2x–5x mark safety band",
        estTpUsd: null,
        estSlUsd: null,
        riskReward: null,
      };
    }
    refEntryE18 = parsedLim.value;
  }

  let tpPnl: bigint | null = null;
  const rawTp = params.takeProfitPriceUsd.trim();
  if (rawTp !== "") {
    const parsedTp = parseDecimal(rawTp, PRICE_SCALE, "refuse");
    if (!parsedTp.ok || parsedTp.value <= 0n) {
      return {
        error: "Take profit must be a positive USD price",
        estTpUsd: null,
        estSlUsd: null,
        riskReward: null,
      };
    }
    if (refEntryE18 !== null) {
      const okTp = isLong ? parsedTp.value > refEntryE18 : parsedTp.value < refEntryE18;
      if (!okTp) {
        return {
          error: isLong
            ? "Take profit must be above entry price"
            : "Take profit must be below entry price",
          estTpUsd: null,
          estSlUsd: null,
          riskReward: null,
        };
      }
      if (size?.ok && size.value > 0n) {
        const diff = isLong ? parsedTp.value - refEntryE18 : refEntryE18 - parsedTp.value;
        tpPnl = (size.value * diff) / refEntryE18;
      }
    }
  }

  let slPnl: bigint | null = null;
  const rawSl = params.stopLossPriceUsd.trim();
  if (rawSl !== "") {
    const parsedSl = parseDecimal(rawSl, PRICE_SCALE, "refuse");
    if (!parsedSl.ok || parsedSl.value <= 0n) {
      return {
        error: "Stop loss must be a positive USD price",
        estTpUsd: null,
        estSlUsd: null,
        riskReward: null,
      };
    }
    if (refEntryE18 !== null) {
      const okSl = isLong ? parsedSl.value < refEntryE18 : parsedSl.value > refEntryE18;
      if (!okSl) {
        return {
          error: isLong
            ? "Stop loss must be below entry price"
            : "Stop loss must be above entry price",
          estTpUsd: null,
          estSlUsd: null,
          riskReward: null,
        };
      }
      if (liq?.ok && liq.value > 0n) {
        const safer = isLong ? parsedSl.value > liq.value : parsedSl.value < liq.value;
        if (!safer) {
          return {
            error: isLong
              ? "Stop loss must be above est. liquidation"
              : "Stop loss must be below est. liquidation",
            estTpUsd: null,
            estSlUsd: null,
            riskReward: null,
          };
        }
      }
      if (size?.ok && size.value > 0n) {
        const diff = isLong ? parsedSl.value - refEntryE18 : refEntryE18 - parsedSl.value;
        slPnl = (size.value * diff) / refEntryE18;
      }
    }
  }

  let riskReward: string | null = null;
  if (tpPnl !== null && slPnl !== null && tpPnl > 0n && slPnl < 0n) {
    const ratioE2 = (tpPnl * 100n) / -slPnl;
    riskReward = `${toDecimalString(ratioE2, 2)}R`;
  }

  return {
    error: null,
    estTpUsd: tpPnl === null ? null : formatSignedUsdE6(tpPnl),
    estSlUsd: slPnl === null ? null : formatSignedUsdE6(slPnl),
    riskReward,
  };
}
