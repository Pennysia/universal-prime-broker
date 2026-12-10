/**
 * Labels and hover text for the reasons a swap was not priced or not counted. The guard
 * thresholds (decision 0006) are formatted from core's constants, as on the Assumptions card.
 */
import { formatBps, formatUsd } from "@upb/core/format";
import type { CostClass, FillRow, SkipReason, UnpricedReason } from "@upb/core/model/report";
import {
  DUST_USD,
  IMPLAUSIBLE_BAND_FACTOR,
  IMPLAUSIBLE_FLOOR_CENTI_BPS,
  MAX_BAND_CENTI_BPS,
  MIN_REFERENCE_RESERVE_USD,
} from "@upb/core/report-math";
import { shortAddress } from "../ui/links";

/** A short label for a table cell. */
export function unpricedLabel(reason: UnpricedReason): string {
  switch (reason) {
    case "pending":
      return "Pending";
    case "no_pool":
      return "No pool";
    case "no_candle":
      return "No candle";
    case "stale":
      return "Stale";
    case "thin_pool":
      return "Pool too thin";
    case "budget":
      return "Budget reached";
    case "plan_error":
      return "Plan error";
    case "unsupported_token":
      return "Unsupported token";
    case "precision":
      return "Precision";
    case "bad_response":
      return "Bad response";
    case "amount_unsafe":
      return "Amount unsafe";
    case "volatile":
      return "Market moved too much";
    case "dust":
      return "Too small to score";
    case "not_comparable":
      return "Not a plain swap";
  }
}

/** The hover text: why there is no reference. */
export function unpricedTitle(reason: UnpricedReason): string {
  switch (reason) {
    case "pending":
      return "The candle before this fill is not final yet";
    case "no_pool":
      return "No GeckoTerminal pool for this pair";
    case "no_candle":
      return "No candle closed before this fill";
    case "stale":
      return "The last candle is older than the maximum age";
    case "thin_pool":
      return `Pool reserve under ${formatUsd(MIN_REFERENCE_RESERVE_USD)}, or too few prices for a band`;
    case "budget":
      return "CoinGecko budget reached before this swap";
    case "plan_error":
      return "The CoinGecko plan refused the request";
    case "unsupported_token":
      return "Token-2022 extension that changes amounts";
    case "precision":
      return "The price is below the smallest one we can represent";
    case "bad_response":
      return "GeckoTerminal answered with data we could not use";
    case "amount_unsafe":
      return "An amount could not be read exactly";
    case "volatile":
      return `The market moved more than ${formatBps(MAX_BAND_CENTI_BPS)} around this fill`;
    case "dust":
      return `Worth under ${formatUsd(DUST_USD)} at the market price`;
    case "not_comparable":
      return `More than ${IMPLAUSIBLE_BAND_FACTOR} × band and ${formatBps(IMPLAUSIBLE_FLOOR_CENTI_BPS)} from the market: not a plain swap`;
  }
}

export function skipLabel(reason: SkipReason): string {
  switch (reason) {
    case "failed_tx":
      return "Failed";
    case "not_signer":
      return "Not signer";
    case "transfer":
      return "Transfer";
    case "multi_leg":
      return "Multi-leg";
    case "no_change":
      return "No change";
    case "amount_unsafe":
      return "Amount unsafe";
  }
}

export function classLabel(cls: CostClass): string {
  switch (cls) {
    case "cost":
      return "Cost";
    case "improvement":
      return "Improvement";
    case "noise":
      return "Noise";
  }
}

/** Why vs market is unknown for this row. */
export function vsMarketWhy(row: FillRow): string {
  if (row.unpricedReason !== null) return unpricedTitle(row.unpricedReason);
  return "No reference";
}

/** A leg's symbol, or its shortened mint. */
export function legLabel(leg: { symbol: string | null; mint: string }): string {
  return leg.symbol ?? shortAddress(leg.mint);
}
