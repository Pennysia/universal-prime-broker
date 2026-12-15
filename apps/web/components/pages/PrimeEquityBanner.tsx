"use client";

import { useEffect, useMemo, useState } from "react";
import {
  type LivePriceStreamSnapshot,
  useLivePriceStream,
} from "../../lib/market/useLivePriceStream";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedUsdDecimal,
  formatUsdDecimal,
  parseSignedUsdE18,
} from "../account/perps-account-api";
import styles from "./PrimeEquityBanner.module.css";
import { computeLivePrimeEquity, type PrimeSpotHoldingWire } from "./prime-equity-live";

export type { PrimeSpotHoldingWire };

export interface PrimeAccountBannerWire {
  readonly wallet: string;
  readonly observedAt: number;
  readonly spot: {
    readonly ok: boolean;
    readonly totalUsd: string | null;
    readonly holdingCount: number;
    readonly holdings?: readonly PrimeSpotHoldingWire[];
  };
  readonly perps: {
    readonly ok: boolean;
    readonly totalCollateralUsd: string | null;
    readonly totalUnrealizedPnlUsd: string | null;
    readonly positionCount: number;
  };
  readonly unified: {
    readonly totalEquityUsd: string | null;
  };
  readonly capabilities: {
    readonly spotSourcesEnabled: number;
    readonly spotSourcesTotal: number;
    readonly perpsVenuesTotal: number;
    readonly intentSolversCount: number;
    readonly sponsorship: {
      readonly mode: "privy" | "kora" | "none";
      readonly enabled: boolean;
    };
  };
}

export interface PrimeEquityBannerProps {
  readonly wallet: string;
  readonly refreshKey?: number;
  readonly initialPrime?: PrimeAccountBannerWire | null;
  readonly liveStreamOverride?: LivePriceStreamSnapshot | null;
  readonly fetchFn?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

function sponsorshipBadge(sponsorship: PrimeAccountBannerWire["capabilities"]["sponsorship"]): {
  readonly label: string;
  readonly active: boolean;
} {
  if (sponsorship.enabled && sponsorship.mode === "privy") {
    return { label: "Privy Gasless", active: true };
  }
  if (sponsorship.enabled && sponsorship.mode === "kora") {
    return { label: "Kora Gasless", active: true };
  }
  return { label: "Standard Gas", active: false };
}

/** Unified Prime Broker equity + execution-reach + gas sponsorship bar for connected wallets. */
export function PrimeEquityBanner({
  wallet,
  refreshKey = 0,
  initialPrime,
  liveStreamOverride,
  fetchFn = defaultFetch,
}: PrimeEquityBannerProps) {
  const [data, setData] = useState<PrimeAccountBannerWire | null>(initialPrime ?? null);
  const [loading, setLoading] = useState(initialPrime === undefined);

  useEffect(() => {
    if (initialPrime !== undefined || refreshKey < 0) return;
    const ctrl = new AbortController();
    setLoading(true);
    void fetchFn(`/api/v1/account/prime?wallet=${encodeURIComponent(wallet)}`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<PrimeAccountBannerWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && "unified" in body) {
          setData(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [wallet, refreshKey, initialPrime, fetchFn]);

  const spotMints = useMemo(
    () => (data?.spot.ok ? (data.spot.holdings ?? []).map((h) => h.mint) : []),
    [data],
  );
  const stream = useLivePriceStream(spotMints, {
    enabled: spotMints.length > 0,
    override: liveStreamOverride ?? null,
  });

  if (data === null) {
    if (!loading) return null;
    return (
      <section className={styles["banner"]} aria-label="Prime broker equity summary">
        <p className={styles["loading"]}>Loading unified Prime Broker equity…</p>
      </section>
    );
  }

  const live = computeLivePrimeEquity(data, stream);
  const gas = sponsorshipBadge(data.capabilities.sponsorship);
  const pnlE18 = parseSignedUsdE18(data.perps.totalUnrealizedPnlUsd);
  const pnlTone =
    pnlE18 !== null && pnlE18 > 0n
      ? styles["positive"]
      : pnlE18 !== null && pnlE18 < 0n
        ? styles["negative"]
        : undefined;
  const liveTone =
    live.isLive && live.direction === "up"
      ? styles["valueUp"]
      : live.isLive && live.direction === "down"
        ? styles["valueDown"]
        : undefined;
  const streamStaleLabel =
    stream.lastErrorReason === "stream_disconnected" || stream.lastErrorReason === "stream_paused"
      ? "Reconnecting…"
      : "Stream stale";

  return (
    <section className={styles["banner"]} aria-label="Prime broker equity summary">
      <div className={styles["head"]}>
        <span className={styles["title"]}>Prime Broker account</span>
        <div className={styles["badges"]}>
          {spotMints.length > 0 && live.isLive ? (
            <span className={cx(styles["streamBadge"], styles["streamBadgeLive"])}>
              <span className={styles["streamDot"]} aria-hidden="true" />
              <span>Live</span>
            </span>
          ) : spotMints.length > 0 && stream.status === "stale" ? (
            <span className={cx(styles["streamBadge"], styles["streamBadgeStale"])} role="status">
              <span className={styles["streamDotStale"]} aria-hidden="true" />
              <span>{streamStaleLabel}</span>
            </span>
          ) : spotMints.length > 0 && stream.status === "connecting" ? (
            <span className={styles["streamBadge"]}>Connecting…</span>
          ) : null}
          <span className={cx(styles["gasBadge"], gas.active && styles["gasBadgeOn"])}>
            {gas.label}
          </span>
        </div>
      </div>

      <dl className={styles["grid"]}>
        <div className={styles["cell"]}>
          <dt className={styles["label"]}>Total Prime Equity</dt>
          <dd className={cx(styles["value"], liveTone)}>
            {formatUsdDecimal(live.unifiedTotalEquityUsd)}
          </dd>
          <dd className={styles["note"]}>
            {live.unifiedTotalEquityUsd !== null
              ? live.isLive
                ? "Spot (live) + Perps margin + uPnL"
                : "Spot + Perps margin + uPnL"
              : "Partial or unpriced feed"}
          </dd>
        </div>

        <div className={styles["cell"]}>
          <dt className={styles["label"]}>Spot Equity</dt>
          <dd className={cx(styles["value"], liveTone)}>
            {data.spot.ok ? formatUsdDecimal(live.spotTotalUsd) : "—"}
          </dd>
          <dd className={styles["note"]}>
            {data.spot.ok
              ? `${data.spot.holdingCount} ${data.spot.holdingCount === 1 ? "holding" : "holdings"}${live.isLive ? " · Live" : ""}`
              : "Spot feed unavailable"}
          </dd>
        </div>

        <div className={styles["cell"]}>
          <dt className={styles["label"]}>Perps Collateral &amp; uPnL</dt>
          <dd className={styles["value"]}>
            {data.perps.ok ? formatUsdDecimal(data.perps.totalCollateralUsd) : "—"}
          </dd>
          <dd className={cx(styles["note"], pnlTone)}>
            {data.perps.ok
              ? `uPnL ${formatSignedUsdDecimal(data.perps.totalUnrealizedPnlUsd)}`
              : "Perps feed unavailable"}
          </dd>
        </div>

        <div className={styles["cell"]}>
          <dt className={styles["label"]}>Execution Reach</dt>
          <dd className={styles["reachValue"]}>
            {data.capabilities.spotSourcesEnabled}/{data.capabilities.spotSourcesTotal} spot ·{" "}
            {data.capabilities.perpsVenuesTotal} perps · {data.capabilities.intentSolversCount}{" "}
            intents
          </dd>
          <dd className={styles["note"]}>Live routing &amp; intent solvers</dd>
        </div>
      </dl>
    </section>
  );
}
