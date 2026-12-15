"use client";

/**
 * Live SSE price status pill and active quote-drift warning banner for `BuyBox`.
 * Fails closed whenever the SSE stream disconnects or emits a null/errored tick.
 */
import type { Offer } from "@upb/core/model/offer";
import { useMemo, useRef } from "react";
import { formatUsd, type TokenMarketData } from "../../lib/market/catalog";
import {
  type LivePriceStreamSnapshot,
  type LivePriceTick,
  type PriceDirection,
  useLivePriceStream,
} from "../../lib/market/useLivePriceStream";
import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";

export const DEFAULT_DRIFT_THRESHOLD_BPS = 50;

export interface QuoteDriftInfo {
  readonly driftBps: number;
  readonly pctText: string;
  readonly direction: "up" | "down";
  readonly thresholdBps: number;
}

const validPos = (n: number | null | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;

/** Extracts a comparable price ratio (base/quote when both priced, else base USD). */
export function extractPairRatio(
  baseUsd: number | null | undefined,
  quoteUsd: number | null | undefined,
): number | null {
  if (!validPos(baseUsd)) return null;
  if (validPos(quoteUsd)) return baseUsd / quoteUsd;
  return quoteUsd === null || quoteUsd === undefined ? baseUsd : null;
}

/**
 * Returns quote-drift metadata when live price moved strictly beyond `slippageBps` (default 50 bps)
 * from the quote's baseline price. Always fails closed to `null` on missing/invalid inputs.
 */
export function computeQuoteDrift(params: {
  readonly baselineRatio: number | null;
  readonly liveRatio: number | null;
  readonly slippageBps?: number | null;
}): QuoteDriftInfo | null {
  const { baselineRatio, liveRatio, slippageBps } = params;
  if (!validPos(baselineRatio) || !validPos(liveRatio)) return null;
  const thresholdBps = validPos(slippageBps) ? slippageBps : DEFAULT_DRIFT_THRESHOLD_BPS;
  const deltaRatio = (liveRatio - baselineRatio) / baselineRatio;
  const driftBps = Math.abs(deltaRatio) * 10_000;
  if (driftBps <= thresholdBps) return null;
  return {
    driftBps,
    pctText: (Math.abs(deltaRatio) * 100).toFixed(2),
    direction: deltaRatio >= 0 ? "up" : "down",
    thresholdBps,
  };
}

function liveTickPrice(tick: LivePriceTick | undefined): number | null {
  if (tick === undefined || tick.reason !== null || !validPos(tick.priceUsd)) return null;
  return tick.priceUsd;
}

export interface BuyBoxLiveState {
  readonly stream: LivePriceStreamSnapshot;
  readonly baseTick: LivePriceTick | undefined;
  readonly liveBasePriceUsd: number | null;
  readonly drift: QuoteDriftInfo | null;
  readonly effectiveMarketByMint: ReadonlyMap<string, TokenMarketData>;
}

/** Subscribes `BuyBox` to live SSE ticks for base + counter mints and tracks active quote drift. */
export function useBuyBoxLive(params: {
  readonly baseMint: string;
  readonly counterMint: string;
  readonly offer: Offer | null;
  readonly quoteKey: string | null;
  readonly slippageBps: number;
  readonly marketByMint: ReadonlyMap<string, TokenMarketData>;
  readonly liveStreamOverride?: LivePriceStreamSnapshot | null | undefined;
}): BuyBoxLiveState {
  const { baseMint, counterMint, offer, quoteKey, slippageBps, marketByMint, liveStreamOverride } =
    params;

  const stream = useLivePriceStream([baseMint, counterMint], {
    override: liveStreamOverride ?? null,
  });

  const baseTick = stream.ticks[baseMint];
  const counterTick = stream.ticks[counterMint];
  const liveBasePriceUsd = stream.status === "live" ? liveTickPrice(baseTick) : null;
  const liveCounterPriceUsd = stream.status === "live" ? liveTickPrice(counterTick) : null;

  const snapshotRatio = extractPairRatio(
    marketByMint.get(baseMint)?.priceUsd ?? null,
    marketByMint.get(counterMint)?.priceUsd ?? null,
  );
  const liveRatio = extractPairRatio(liveBasePriceUsd, liveCounterPriceUsd);

  const baselineRef = useRef<{ readonly id: string; readonly ratio: number } | null>(null);
  const quoteIdentity = offer !== null ? `${quoteKey ?? ""}|${offer.id}|${offer.quotedAt}` : null;

  let baselineRatio: number | null = null;
  if (quoteIdentity === null) {
    baselineRef.current = null;
  } else if (liveStreamOverride !== undefined && liveStreamOverride !== null) {
    baselineRatio = snapshotRatio;
  } else {
    if (baselineRef.current?.id !== quoteIdentity) {
      const initial = liveRatio ?? snapshotRatio;
      baselineRef.current = initial !== null ? { id: quoteIdentity, ratio: initial } : null;
    }
    baselineRatio = baselineRef.current?.ratio ?? null;
  }

  const drift =
    offer !== null && stream.status === "live"
      ? computeQuoteDrift({ baselineRatio, liveRatio, slippageBps })
      : null;

  const effectiveMarketByMint = useMemo(() => {
    if (stream.status !== "live") return marketByMint;
    let changed = false;
    const next = new Map(marketByMint);
    for (const [mint, priceUsd] of [
      [baseMint, liveBasePriceUsd],
      [counterMint, liveCounterPriceUsd],
    ] as const) {
      if (priceUsd === null) continue;
      const prev = next.get(mint);
      if (prev !== undefined && prev.priceUsd !== priceUsd) {
        next.set(mint, { ...prev, priceUsd });
        changed = true;
      }
    }
    return changed ? next : marketByMint;
  }, [stream.status, marketByMint, baseMint, counterMint, liveBasePriceUsd, liveCounterPriceUsd]);

  return { stream, baseTick, liveBasePriceUsd, drift, effectiveMarketByMint };
}

function directionTone(direction: PriceDirection): string | undefined {
  if (direction === "up") return styles["livePillUp"];
  if (direction === "down") return styles["livePillDown"];
  return undefined;
}

/** Subtle SSE connection & freshness pill in the `BuyBox` header (fails closed on stale/error). */
export function BuyBoxLivePill({
  status,
  tick,
  lastErrorReason,
}: {
  readonly status: LivePriceStreamSnapshot["status"];
  readonly tick: LivePriceTick | undefined;
  readonly lastErrorReason: string | null;
}) {
  const tickPrice = liveTickPrice(tick);
  if (status === "live" && tickPrice !== null) {
    return (
      <span
        className={cx(styles["livePill"], directionTone(tick?.direction ?? "flat"))}
        title={`Live SSE price: ${formatUsd(tickPrice)}`}
      >
        <span className={styles["liveDot"]} aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }
  if (status === "stale" || (tick !== undefined && tick.reason !== null)) {
    const reason = tick?.reason ?? lastErrorReason;
    const label =
      reason === "stream_disconnected" || reason === "stream_paused"
        ? "Reconnecting…"
        : "Price stale";
    return (
      <span
        className={cx(styles["livePill"], styles["livePillStale"])}
        role="status"
        title={reason !== null ? `Live stream unavailable (${reason})` : "Live stream stale"}
      >
        <span className={styles["liveDotStale"]} aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === "connecting") {
    return (
      <span
        className={cx(styles["livePill"], styles["livePillMuted"])}
        title="Connecting live price stream"
      >
        <span className={styles["liveDotMuted"]} aria-hidden="true" />
        <span>Connecting</span>
      </span>
    );
  }
  return null;
}

/** Header row for `BuyBox` with Spot/Perp title, info tooltip, and live SSE status pill. */
export function BuyBoxHead({
  isSpot,
  leverage,
  symbol,
  perpSymbol,
  status,
  tick,
  lastErrorReason,
}: {
  readonly isSpot: boolean;
  readonly leverage: number;
  readonly symbol: string;
  readonly perpSymbol: string;
  readonly status: LivePriceStreamSnapshot["status"];
  readonly tick: LivePriceTick | undefined;
  readonly lastErrorReason: string | null;
}) {
  return (
    <div className={styles["head"]}>
      <h2 id="buybox-heading" className={styles["title"]}>
        {isSpot ? "Spot" : `Perp · ${leverage}x`}
      </h2>
      <button
        type="button"
        className={styles["infoBtn"]}
        aria-label={`About ${isSpot ? "spot swaps" : "perpetual futures"} for ${symbol}`}
        aria-describedby="buybox-spot-tip"
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
        <span id="buybox-spot-tip" role="tooltip" className={styles["infoTip"]}>
          {isSpot
            ? `Spot: buy or sell ${symbol} directly across Solana liquidity providers with on-chain minimum output protection and no standing token approvals.`
            : `Perp (${leverage}x): compare leveraged ${perpSymbol} positions across Pacifica, Phoenix Perps, and Jupiter Perps.`}
        </span>
      </button>
      <BuyBoxLivePill status={status} tick={tick} lastErrorReason={lastErrorReason} />
    </div>
  );
}

/** Inline quote-drift warning banner with 1-click Refresh when live spot moves past slippage. */
export function BuyBoxDriftBanner({
  drift,
  disabled,
  loading,
  onRefresh,
}: {
  readonly drift: QuoteDriftInfo;
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly onRefresh: () => void;
}) {
  return (
    <div className={styles["driftBanner"]} role="status" aria-live="polite">
      <span className={styles["driftText"]}>
        Market moved {drift.pctText}% since quote — refresh before signing
      </span>
      <button
        type="button"
        className={styles["driftRefreshBtn"]}
        disabled={disabled || loading}
        onClick={onRefresh}
      >
        {loading ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
