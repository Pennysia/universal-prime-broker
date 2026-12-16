"use client";

/**
 * Live LP Rug / Injection Radar card fetching `/api/v1/tokens/:mint/lp-events`:
 * displays 24h net LP flow (adds vs removes, largest removal), drain warning banner when
 * >= $50k LP is pulled in 24h, and a live event feed with Solscan links. Fails closed on
 * Demo/Keyless (`plan_error`) or unavailable telemetry without synthesizing lock %.
 */

import { DASH } from "@upb/core/format";
import { useEffect, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { accountUrl, poolUrl, shortAddress, txUrl } from "../../lib/ui/links";
import { Badge, type BadgeTone } from "../ui/Badge";
import { ExternalLink } from "../ui/ExternalLink";
import { SkeletonTable } from "../ui/Skeleton";
import { formatTimeAgo } from "./depth/types";
import styles from "./TokenLpRadar.module.css";
import {
  buildLpDrainAlert,
  fetchTokenLpCached,
  formatShortAge,
  formatSignedUsd,
  type TokenLpPayload,
} from "./TokenLpRadarClient";

export interface TokenLpRadarProps {
  readonly mint: string;
  readonly symbol: string;
  readonly initialData?: TokenLpPayload | null;
  readonly nowMs?: number;
  readonly className?: string;
}

const MAX_FEED_ROWS = 12;

function statusBadge(lp: TokenLpPayload | null): { label: string; tone: BadgeTone } {
  if (lp === null) return { label: "Unavailable", tone: "neutral" };
  if (lp.reason === "plan_error") return { label: "Analyst+ required", tone: "neutral" };
  if (lp.reason === "dex_unsupported") return { label: "DEX untracked", tone: "neutral" };
  if (lp.reason !== null) return { label: "Unavailable", tone: "neutral" };
  if (lp.summary.significantDrain) return { label: "Drain alert", tone: "negative" };
  const net = lp.summary.netFlowUsd24h;
  if (net !== null && net > 0) return { label: "Net inflow", tone: "positive" };
  if (net !== null && net < 0) return { label: "Net outflow", tone: "warn" };
  return { label: "Quiet 24h", tone: "neutral" };
}

function emptyMessage(symbol: string, lp: TokenLpPayload | null): string {
  if (lp?.reason === "plan_error") {
    return `Live LP add/remove telemetry for ${symbol} requires a CoinGecko Analyst+ API plan.`;
  }
  if (lp?.reason === "no_pool") {
    return `No active Solana liquidity pool found for ${symbol}.`;
  }
  if (lp?.reason === "dex_unsupported") {
    return `CoinGecko LP events are not tracked for ${symbol}'s active DEX pools (tracked on PumpSwap & Meteora DAMM v2).`;
  }
  return `Live LP radar unavailable for ${symbol}${lp?.reason ? ` (${lp.reason})` : ""}.`;
}

export function TokenLpRadar({ mint, symbol, initialData, nowMs, className }: TokenLpRadarProps) {
  const [data, setData] = useState<TokenLpPayload | null>(initialData ?? null);
  const [loading, setLoading] = useState<boolean>(initialData === undefined);

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchTokenLpCached(mint).then((payload) => {
      if (!active) return;
      setData(payload);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [mint, initialData]);

  const refNow = nowMs ?? data?.observedAt ?? 0;
  const badge = statusBadge(data);
  const drainAlert = buildLpDrainAlert(data, refNow > 0 ? refNow : undefined);
  const poolHref = data?.poolAddress ? poolUrl(data.poolAddress) : null;
  const summary = data?.summary;
  const netTone =
    summary?.netFlowUsd24h === null || summary?.netFlowUsd24h === undefined
      ? ""
      : summary.netFlowUsd24h > 0
        ? styles["positive"]
        : summary.netFlowUsd24h < 0
          ? styles["negative"]
          : "";
  const largest = summary?.largestRemoval24h ?? null;
  const largestAge = formatShortAge(
    largest?.ageMs ??
      (largest?.blockTimestamp != null && refNow > 0
        ? Math.max(0, refNow - largest.blockTimestamp)
        : null),
  );

  return (
    <section
      className={cx(styles["card"], className)}
      aria-label={`${symbol} live LP liquidity radar`}
      aria-busy={loading}
    >
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h3 className={styles["title"]}>Live LP Radar</h3>
          {data?.poolAddress ? (
            <span className={styles["poolLink"]}>
              {poolHref ? (
                <ExternalLink href={poolHref} title={data.poolAddress}>
                  Pool {shortAddress(data.poolAddress)}
                </ExternalLink>
              ) : (
                `Pool ${shortAddress(data.poolAddress)}`
              )}
            </span>
          ) : null}
        </div>
        {!loading ? <Badge tone={badge.tone}>{badge.label}</Badge> : null}
      </div>

      {loading ? (
        <SkeletonTable rows={4} label={`Loading ${symbol} primary pool LP events…`} compact />
      ) : data === null || data.reason !== null ? (
        <p className={styles["empty"]} role="status">
          {emptyMessage(symbol, data)}
        </p>
      ) : (
        <>
          {drainAlert !== null ? (
            <div className={styles["drainBanner"]} role="alert">
              <span className={styles["drainTitle"]}>{drainAlert.title}</span>
              <span className={styles["drainDetail"]}>{drainAlert.detail}</span>
            </div>
          ) : null}

          <dl className={styles["summaryGrid"]}>
            <div className={styles["statCell"]}>
              <dt>Net 24h LP flow</dt>
              <dd className={netTone}>{formatSignedUsd(summary?.netFlowUsd24h)}</dd>
            </div>
            <div className={styles["statCell"]}>
              <dt>24h LP added</dt>
              <dd className={styles["positive"]}>
                {summary?.addedUsd24h !== null && summary?.addedUsd24h !== undefined
                  ? formatCompact(summary.addedUsd24h)
                  : DASH}
                {summary?.addCount24h !== null && summary?.addCount24h !== undefined ? (
                  <span className={styles["statSub"]}> ({summary.addCount24h})</span>
                ) : null}
              </dd>
            </div>
            <div className={styles["statCell"]}>
              <dt>24h LP removed</dt>
              <dd className={summary?.removedUsd24h ? styles["negative"] : ""}>
                {summary?.removedUsd24h !== null && summary?.removedUsd24h !== undefined
                  ? formatCompact(summary.removedUsd24h)
                  : DASH}
                {summary?.removeCount24h !== null && summary?.removeCount24h !== undefined ? (
                  <span className={styles["statSub"]}> ({summary.removeCount24h})</span>
                ) : null}
              </dd>
            </div>
            <div className={styles["statCell"]}>
              <dt>Largest 24h removal</dt>
              <dd className={largest !== null ? styles["negative"] : ""}>
                {largest !== null ? formatCompact(largest.volumeUsd) : DASH}
                {largestAge !== null ? (
                  <span className={styles["statSub"]}> · {largestAge}</span>
                ) : null}
              </dd>
            </div>
          </dl>

          {data.events.length === 0 ? (
            <p className={styles["empty"]} role="status">
              No recent LP add or remove events observed on this pool.
            </p>
          ) : (
            <ul className={styles["feed"]} aria-label={`${symbol} recent LP events`}>
              {data.events.slice(0, MAX_FEED_ROWS).map((ev) => {
                const txHref = ev.txHash ? txUrl(ev.txHash) : null;
                const actorHref = ev.txFromAddress ? accountUrl(ev.txFromAddress) : null;
                return (
                  <li key={ev.id} className={styles["eventRow"]}>
                    <Badge tone={ev.kind === "add" ? "positive" : "negative"}>
                      {ev.kind === "add" ? "Add LP" : "Remove"}
                    </Badge>
                    <span className={styles["mono"]}>
                      {ev.volumeUsd !== null ? formatCompact(ev.volumeUsd) : DASH}
                    </span>
                    <span className={cx(styles["monoMuted"], styles["eventActor"])}>
                      {ev.txFromAddress ? (
                        actorHref ? (
                          <ExternalLink href={actorHref} title={ev.txFromAddress}>
                            {shortAddress(ev.txFromAddress)}
                          </ExternalLink>
                        ) : (
                          shortAddress(ev.txFromAddress)
                        )
                      ) : (
                        DASH
                      )}
                    </span>
                    <span className={styles["monoMuted"]}>
                      {refNow > 0 && ev.blockTimestamp !== null
                        ? formatTimeAgo(ev.blockTimestamp, refNow)
                        : DASH}
                      {ev.txHash && txHref ? (
                        <>
                          {" "}
                          <ExternalLink href={txHref} title={`Inspect ${ev.txHash} on Solscan`}>
                            ↗
                          </ExternalLink>
                        </>
                      ) : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <p className={styles["credit"]}>On-chain pool liquidity events provided by CoinGecko.</p>
    </section>
  );
}
