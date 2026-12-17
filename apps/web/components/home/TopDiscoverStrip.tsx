"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type EnrichedToken, formatCompact, formatCompactCount } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import type { LaunchpadToken, NewTokensResponse } from "../markets/types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./TopDiscoverStrip.module.css";

const TOP_LIMIT = 5;
const NEW_CACHE_MS = 60_000;

let cachedNew: { tokens: readonly LaunchpadToken[]; fetchedAt: number } | null = null;
let newInFlight: Promise<readonly LaunchpadToken[] | null> | null = null;

/** Returns cached live launchpad tokens if still fresh, otherwise null. */
export function getCachedNewTokens(): readonly LaunchpadToken[] | null {
  return cachedNew && Date.now() - cachedNew.fetchedAt < NEW_CACHE_MS ? cachedNew.tokens : null;
}

/** Fetches `/api/v1/new-tokens?filter=all` with 60s cache and single-flight deduplication. */
export function loadNewTokens(): Promise<readonly LaunchpadToken[] | null> {
  const fresh = getCachedNewTokens();
  if (fresh) return Promise.resolve(fresh);
  if (newInFlight) return newInFlight;
  newInFlight = fetch("/api/v1/new-tokens?filter=all", { headers: { accept: "application/json" } })
    .then(async (res) => {
      const body = res.ok ? ((await res.json()) as Partial<NewTokensResponse> | null) : null;
      if (!Array.isArray(body?.tokens)) return null;
      cachedNew = { tokens: body.tokens, fetchedAt: Date.now() };
      return body.tokens;
    })
    .catch(() => null)
    .finally(() => {
      newInFlight = null;
    });
  return newInFlight;
}

function compareNullableDesc(a: number | null, b: number | null): number {
  return a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : b - a;
}

/** Top 5 reviewed tokens ranked by highest Market Cap descending. */
export function selectHotByMarketCapTop5(
  tokens: readonly EnrichedToken[],
): readonly EnrichedToken[] {
  return [...tokens]
    .sort(
      (a, b) =>
        compareNullableDesc(a.marketCapUsd, b.marketCapUsd) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, TOP_LIMIT);
}

/** Top 5 non-stable tokens ranked by highest 24h % gain descending (never big losers first). */
export function selectTopGainersTop5(tokens: readonly EnrichedToken[]): readonly EnrichedToken[] {
  return tokens
    .filter((t) => t.category !== "stable")
    .sort(
      (a, b) =>
        compareNullableDesc(a.change24hPct, b.change24hPct) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, TOP_LIMIT);
}

const ICON_PATHS = {
  hot: "M13.2 2 4.5 13.4h6.1L9.8 22l9.7-11.8h-6.2L13.2 2z",
  gainers: "M16 6l2.3 2.3-4.9 4.9-4-4L2 16.6 3.4 18l6-6 4 4 6.3-6.3L22 12V6z",
  new: "M12 2.5 14.4 9l6.6 2.4-6.6 2.4L12 20.5l-2.4-6.7L3 11.4 9.6 9 12 2.5z",
} as const;
const ICON_CLS = {
  hot: styles["iconHot"],
  gainers: styles["iconGainers"],
  new: styles["iconNew"],
} as const;

function CardHead(p: { href: string; kind: keyof typeof ICON_PATHS; title: string }) {
  return (
    <Link href={p.href} className={styles["headLink"]}>
      <svg
        className={cx(styles["headIcon"], ICON_CLS[p.kind])}
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d={ICON_PATHS[p.kind]} />
      </svg>
      <span>{p.title}</span>
      <span className={styles["chev"]} aria-hidden="true">
        ›
      </span>
    </Link>
  );
}

/** Hook returning live launchpad tokens with 60s memory cache (deterministic when `initial` is passed). */
export function useLiveNewTokens(initial?: readonly LaunchpadToken[] | null) {
  const [tokens, setTokens] = useState(() =>
    initial !== undefined ? initial : getCachedNewTokens(),
  );
  const [loading, setLoading] = useState(() => initial === undefined && !getCachedNewTokens());
  useEffect(() => {
    if (initial !== undefined) return;
    let active = true;
    void loadNewTokens().then((rows) => {
      if (!active) return;
      if (rows !== null) setTokens(rows);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [initial]);
  return { tokens, loading };
}

export function HoldersIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className ?? styles["metricIcon"]}
      width="13"
      height="12"
      viewBox="0 0 26 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <circle cx="9.5" cy="7.5" r="4" />
      <path d="M2 20.5c0-3.8 3.2-6.5 7.5-6.5s7.5 2.7 7.5 6.5v1H2v-1z" />
      <circle cx="18.5" cy="8.5" r="3" />
      <path d="M18.5 14c2.9 0 5.5 1.9 5.5 5v2.5h-5.2v-1c0-2.1-.9-4.1-2.4-5.5.6-.6 1.3-1 2.1-1z" />
    </svg>
  );
}

export function DropIcon({ className }: { readonly className?: string }) {
  return (
    <svg
      className={className ?? styles["metricIcon"]}
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 2.6C8.8 6.8 6 10.6 6 14.2a6 6 0 0 0 12 0c0-3.6-2.8-7.4-6-11.6z" />
    </svg>
  );
}

function ReviewedDiscoverCard(p: {
  title: string;
  href: string;
  iconKind: "hot" | "gainers";
  metric: "mcap" | "change";
  rows: readonly EnrichedToken[];
}) {
  return (
    <div className={styles["col"]}>
      <CardHead href={p.href} kind={p.iconKind} title={p.title} />
      <article className={styles["card"]}>
        <ul className={styles["list"]}>
          {p.rows.map((token) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} prefetch={false} className={styles["row"]}>
                <span className={styles["left"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={24}
                  />
                  <span className={styles["name"]}>{token.symbol}</span>
                </span>
                <span className={styles["right"]}>
                  {p.metric === "mcap" ? (
                    <span className={styles["mcap"]} title="Market cap">
                      {token.marketCapUsd !== null
                        ? `${formatCompact(token.marketCapUsd)} mcap`
                        : "—"}
                    </span>
                  ) : (
                    <ChangeBadge
                      value={token.change24hPct}
                      variant="arrow"
                      className={styles["change"] ?? ""}
                    />
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </article>
    </div>
  );
}

export interface TopDiscoverStripProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
}

/** 3-card discovery strip (Hot by MCap, Top Gainers by 24h %, Newly Listed by Holders + Liquidity). */
export function TopDiscoverStrip({ tokens, initialNewTokens }: TopDiscoverStripProps) {
  const { tokens: liveNew, loading: loadingNew } = useLiveNewTokens(initialNewTokens);
  const { hot, gainers, byMint } = useMemo(
    () => ({
      hot: selectHotByMarketCapTop5(tokens),
      gainers: selectTopGainersTop5(tokens),
      byMint: new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t])),
    }),
    [tokens],
  );
  const newRows = (liveNew ?? []).slice(0, TOP_LIMIT);
  return (
    <section className={styles["strip"]} aria-label="Discover markets">
      <div className={styles["grid"]}>
        <ReviewedDiscoverCard
          title="Hot"
          href="/explore?tab=rankings#trending"
          iconKind="hot"
          metric="mcap"
          rows={hot}
        />
        <ReviewedDiscoverCard
          title="Top Gainers"
          href="/explore?tab=rankings#gainers"
          iconKind="gainers"
          metric="change"
          rows={gainers}
        />
        <div className={styles["col"]}>
          <CardHead href="/new-tokens" kind="new" title="Newly Listed" />
          <article className={styles["card"]}>
            {newRows.length === 0 ? (
              <div className={styles["emptyBox"]}>
                <p className={styles["emptyText"]}>
                  {loadingNew
                    ? "Scanning newly created Solana pools…"
                    : "Live launchpad scanner updates as new pools open."}
                </p>
                <Link href="/new-tokens" prefetch={false} className={styles["emptyLink"]}>
                  Open new-tokens scanner →
                </Link>
              </div>
            ) : (
              <ul className={styles["list"]}>
                {newRows.map((tok) => {
                  const reviewed = byMint.get(tok.mint);
                  const holders = tok.holders ?? reviewed?.holders ?? null;
                  return (
                    <li key={`${tok.mint}-${tok.poolAddress}`}>
                      <Link
                        href={reviewed ? tokenPath(reviewed.symbol) : "/new-tokens"}
                        prefetch={false}
                        className={styles["row"]}
                      >
                        <span className={styles["left"]}>
                          <TokenLogo
                            url={reviewed?.logoUrl ?? null}
                            mint={tok.mint}
                            symbol={tok.symbol}
                            size={24}
                          />
                          <span className={styles["name"]}>
                            {reviewed?.symbol ?? (tok.symbol.trim() || tok.name)}
                          </span>
                        </span>
                        <span className={styles["right"]}>
                          <span className={styles["metricChip"]} title="Holders">
                            <HoldersIcon />
                            <span>{formatCompactCount(holders)}</span>
                          </span>
                          <span className={styles["metricChip"]} title="Liquidity">
                            <DropIcon />
                            <span>{formatCompact(tok.liquidityUsd)}</span>
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </article>
        </div>
      </div>
    </section>
  );
}
