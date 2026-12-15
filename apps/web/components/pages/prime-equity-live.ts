/**
 * Exact BigInt E18 live spot + unified Prime Broker equity valuation from SSE price ticks.
 * Fails closed to the initial `/api/v1/account/prime` snapshot whenever the stream is not live
 * or ANY held mint has a missing/null/errored tick.
 */
import { plainDecimalFromNumber, priceE18FromDecimal, toDecimalString } from "@upb/core/decimal";
import type { LivePriceStreamSnapshot, PriceDirection } from "../../lib/market/useLivePriceStream";
import { parseSignedUsdE18 } from "../account/perps-account-api";
import type { PrimeAccountBannerWire } from "./PrimeEquityBanner";

const UNSIGNED_INT = /^\d+$/;

export interface PrimeSpotHoldingWire {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly raw: string;
  readonly priceUsd?: number | null;
  readonly valueUsd?: number | null;
}

export interface LivePrimeEquityView {
  readonly isLive: boolean;
  readonly spotTotalUsd: string | null;
  readonly unifiedTotalEquityUsd: string | null;
  readonly direction: PriceDirection;
}

function pow10(decimals: number): bigint {
  return 10n ** BigInt(decimals);
}

/** Revalues Prime Broker spot & unified equity in exact E18 bigint, failing closed on any gap. */
export function computeLivePrimeEquity(
  data: PrimeAccountBannerWire,
  stream: LivePriceStreamSnapshot,
): LivePrimeEquityView {
  const fallback: LivePrimeEquityView = {
    isLive: false,
    spotTotalUsd: data.spot.totalUsd,
    unifiedTotalEquityUsd: data.unified.totalEquityUsd,
    direction: "flat",
  };
  const holdings = data.spot.holdings ?? [];
  if (!data.spot.ok || holdings.length === 0 || stream.status !== "live") {
    return fallback;
  }
  if (data.spot.holdingCount > 0 && holdings.length < data.spot.holdingCount) {
    return fallback;
  }

  let liveSpotE18 = 0n;
  for (const holding of holdings) {
    if (!UNSIGNED_INT.test(holding.raw)) return fallback;
    if (!Number.isInteger(holding.decimals) || holding.decimals < 0 || holding.decimals > 18) {
      return fallback;
    }
    const tick = stream.ticks[holding.mint];
    if (
      tick === undefined ||
      tick.reason !== null ||
      tick.priceUsd === null ||
      !Number.isFinite(tick.priceUsd) ||
      tick.priceUsd <= 0
    ) {
      return fallback;
    }
    const plain = plainDecimalFromNumber(tick.priceUsd);
    if (plain === null) return fallback;
    const priceParsed = priceE18FromDecimal(plain);
    if (!priceParsed.ok) return fallback;
    liveSpotE18 += (BigInt(holding.raw) * priceParsed.value) / pow10(holding.decimals);
  }

  const spotTotalUsd = toDecimalString(liveSpotE18, 18);
  let unifiedTotalEquityUsd: string | null = null;
  if (data.perps.ok) {
    const collatE18 = parseSignedUsdE18(data.perps.totalCollateralUsd);
    const upnlE18 = parseSignedUsdE18(data.perps.totalUnrealizedPnlUsd);
    if (collatE18 !== null && upnlE18 !== null) {
      const totalE18 = liveSpotE18 + collatE18 + upnlE18;
      unifiedTotalEquityUsd = toDecimalString(totalE18 < 0n ? 0n : totalE18, 18);
    }
  }

  const snapSpotE18 = parseSignedUsdE18(data.spot.totalUsd);
  const direction: PriceDirection =
    snapSpotE18 === null || liveSpotE18 === snapSpotE18
      ? "flat"
      : liveSpotE18 > snapSpotE18
        ? "up"
        : "down";

  return { isLive: true, spotTotalUsd, unifiedTotalEquityUsd, direction };
}
