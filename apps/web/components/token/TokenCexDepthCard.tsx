"use client";

/**
 * CEX vs. Solana DEX Orderbook Depth Benchmark card ("Solana vs CEX Orderbooks"):
 * fetches `/api/v1/tokens/:key/cex-depth` and `/api/v1/tokens/:mint/depth` in parallel to
 * compare Pennysia's live best Solana spot quote & depth against major CEX spreads and ±2%
 * orderbook depth (Binance, Coinbase, Bybit, OKX, Kraken). Fails closed to `—` when absent.
 */

import { DASH } from "@upb/core/format";
import { useEffect, useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { providerProfile } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { isSafeHref } from "../../lib/ui/links";
import { Badge } from "../ui/Badge";
import { ExternalLink } from "../ui/ExternalLink";
import { SkeletonTable } from "../ui/Skeleton";
import { type Column, Table } from "../ui/Table";
import type { TokenDepthWithRef } from "./depth/TokenDepthCard";
import { formatImpactBps } from "./depth/types";
import styles from "./TokenCexDepthCard.module.css";
import {
  type CexDepthSummaryWire,
  type CexVenueDepthWire,
  formatSpreadBps,
  formatSpreadPct,
  formatVsRef,
  pickBenchmarkTier,
  spreadTone,
  type TokenCexDepthPayload,
} from "./TokenCexDepthCardTypes";

export type { CexDepthSummaryWire, CexVenueDepthWire, TokenCexDepthPayload };

export interface TokenCexDepthCardProps {
  readonly mint: string;
  readonly symbol: string;
  readonly coinKey?: string;
  readonly initialCex?: TokenCexDepthPayload | null;
  readonly initialSolanaDepth?: TokenDepthWithRef | null;
  readonly className?: string;
}

export function TokenCexDepthCard({
  mint,
  symbol,
  coinKey,
  initialCex,
  initialSolanaDepth,
  className,
}: TokenCexDepthCardProps) {
  const [cex, setCex] = useState<TokenCexDepthPayload | null>(initialCex ?? null);
  const [solDepth, setSolDepth] = useState<TokenDepthWithRef | null>(initialSolanaDepth ?? null);
  const [loading, setLoading] = useState<boolean>(
    initialCex === undefined && initialSolanaDepth === undefined,
  );

  useEffect(() => {
    if (initialCex !== undefined && initialSolanaDepth !== undefined) {
      setCex(initialCex);
      setSolDepth(initialSolanaDepth);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    const keyParam = encodeURIComponent(coinKey ?? mint);
    const mintParam = encodeURIComponent(mint);

    const cexReq =
      initialCex !== undefined
        ? Promise.resolve(initialCex)
        : fetch(`/api/v1/tokens/${keyParam}/cex-depth`, {
            signal: controller.signal,
            headers: { accept: "application/json" },
          })
            .then(async (r) => (r.ok ? ((await r.json()) as TokenCexDepthPayload) : null))
            .catch(() => null);

    const depthReq =
      initialSolanaDepth !== undefined
        ? Promise.resolve(initialSolanaDepth)
        : fetch(`/api/v1/tokens/${mintParam}/depth`, {
            signal: controller.signal,
            headers: { accept: "application/json" },
          })
            .then(async (r) => (r.ok ? ((await r.json()) as TokenDepthWithRef) : null))
            .catch(() => null);

    void Promise.all([cexReq, depthReq]).then(([cexBody, depthBody]) => {
      if (controller.signal.aborted) return;
      setCex(cexBody);
      setSolDepth(depthBody);
      setLoading(false);
    });

    return () => controller.abort();
  }, [mint, coinKey, initialCex, initialSolanaDepth]);

  const columns: readonly Column<CexVenueDepthWire>[] = useMemo(
    () => [
      {
        id: "venue",
        header: "CEX venue",
        cell: (v) => {
          const href = v.tradeUrl !== null && isSafeHref(v.tradeUrl) ? v.tradeUrl : null;
          return (
            <span className={styles["venueCell"]}>
              <span className={styles["venueName"]}>
                {href !== null ? (
                  <ExternalLink href={href} title={`Open ${v.pair} on ${v.exchangeName}`}>
                    {v.exchangeName} ↗
                  </ExternalLink>
                ) : (
                  v.exchangeName
                )}
              </span>
              <span className={styles["venuePair"]}>{v.pair}</span>
            </span>
          );
        },
      },
      {
        id: "price",
        header: "Last USD",
        numeric: true,
        cell: (v) => <span className={styles["mono"]}>{formatUsd(v.lastUsd)}</span>,
      },
      {
        id: "spread",
        header: "Bid-ask spread",
        numeric: true,
        cell: (v) =>
          v.bidAskSpreadBps !== null ? (
            <Badge tone={spreadTone(v.bidAskSpreadBps)}>{formatSpreadBps(v.bidAskSpreadBps)}</Badge>
          ) : (
            <span className={styles["muted"]}>{DASH}</span>
          ),
      },
      {
        id: "depthUp",
        header: "+2% depth",
        numeric: true,
        cell: (v) => <span className={styles["mono"]}>{formatCompact(v.costToMoveUpUsd)}</span>,
      },
      {
        id: "depthDown",
        header: "-2% depth",
        numeric: true,
        cell: (v) => <span className={styles["mono"]}>{formatCompact(v.costToMoveDownUsd)}</span>,
      },
      {
        id: "volume",
        header: "24h vol",
        numeric: true,
        cell: (v) => <span className={styles["mono"]}>{formatCompact(v.volumeUsd)}</span>,
      },
    ],
    [],
  );

  const solTier = pickBenchmarkTier(solDepth);
  const solRouteName =
    solTier?.provider != null
      ? (providerProfile(solTier.provider)?.name ?? solTier.provider)
      : null;
  const venues = cex?.reason === null ? cex.venues : [];
  const summary = cex?.reason === null ? cex.summary : null;
  const bestSpreadBps =
    summary?.bestSpreadPct != null && Number.isFinite(summary.bestSpreadPct)
      ? Math.round(summary.bestSpreadPct * 1_000) / 10
      : null;

  return (
    <section
      className={cx(styles["card"], className)}
      aria-label={`${symbol} Solana vs CEX orderbook depth benchmark`}
      aria-busy={loading}
    >
      <div className={styles["head"]}>
        <div className={styles["titleGroup"]}>
          <h3 className={styles["title"]}>Solana vs CEX Orderbooks</h3>
          <span className={styles["sub"]}>
            Live Pennysia Solana spot depth vs Binance, Coinbase, Bybit, OKX &amp; Kraken ±2% books
          </span>
        </div>
        {!loading ? (
          <Badge tone={venues.length > 0 ? "positive" : "neutral"}>
            {venues.length > 0
              ? `${venues.length} major ${venues.length === 1 ? "CEX" : "CEXes"}`
              : "CEX depth unavailable"}
          </Badge>
        ) : null}
      </div>

      <dl className={styles["benchGrid"]}>
        <div className={styles["benchCell"]}>
          <dt>Pennysia Solana best</dt>
          <dd>
            {solTier !== null ? formatImpactBps(solTier.impactBps) : DASH}
            {solTier !== null ? (
              <span className={styles["benchMeta"]}>
                {" "}
                at ${solTier.sizeUsd.toLocaleString("en-US")}
                {solRouteName ? ` · ${solRouteName}` : ""}
              </span>
            ) : null}
          </dd>
          {solTier?.vsReferenceBps !== undefined && solTier.vsReferenceBps !== null ? (
            <span className={styles["benchMeta"]}>{formatVsRef(solTier.vsReferenceBps)}</span>
          ) : null}
        </div>
        <div className={styles["benchCell"]}>
          <dt>Tightest CEX spread</dt>
          <dd>
            {bestSpreadBps !== null ? formatSpreadBps(bestSpreadBps) : DASH}
            {summary?.bestSpreadVenue ? (
              <span className={styles["benchMeta"]}>
                {" "}
                · {summary.bestSpreadVenue} ({formatSpreadPct(summary.bestSpreadPct)})
              </span>
            ) : null}
          </dd>
        </div>
        <div className={styles["benchCell"]}>
          <dt>Major CEX +2% depth</dt>
          <dd>{formatCompact(summary?.totalDepthUpUsd ?? null)}</dd>
        </div>
        <div className={styles["benchCell"]}>
          <dt>Major CEX -2% depth</dt>
          <dd>{formatCompact(summary?.totalDepthDownUsd ?? null)}</dd>
        </div>
      </dl>

      {loading ? (
        <SkeletonTable rows={4} label={`Loading ${symbol} CEX orderbook benchmark…`} compact />
      ) : cex === null || cex.reason !== null ? (
        <p className={styles["empty"]} role="status">
          Major CEX orderbook depth unavailable for {symbol}
          {cex?.reason ? ` (${cex.reason})` : ""}.
        </p>
      ) : venues.length === 0 ? (
        <p className={styles["empty"]} role="status">
          No active Binance, Coinbase, Bybit, OKX, or Kraken spot markets reported for {symbol}.
        </p>
      ) : (
        <Table
          label={`${symbol} major CEX orderbook depth`}
          columns={columns}
          rows={venues}
          rowKey={(v) => `${v.exchangeId}-${v.pair}`}
        />
      )}

      <p className={styles["credit"]}>CEX orderbook depth &amp; spreads provided by CoinGecko.</p>
    </section>
  );
}
