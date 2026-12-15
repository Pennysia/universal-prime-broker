"use client";

import Link from "next/link";
import { useMemo } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { inferTokenCategory } from "../../lib/market/categories";
import { cx } from "../../lib/ui/cx";
import { shortAddress } from "../../lib/ui/links";
import { TokenLogo } from "../ui/TokenLogo";
import { formatSignedPct, pctTone } from "./health-types";
import {
  formatRelativeAge,
  type TokenUniverseWire,
  type UniverseTokenWire,
  universeTokenHref,
} from "./intelligence-types";
import styles from "./MarketsHub.module.css";
import { formatDecimalUsd } from "./markets-model";
import type { LaunchpadToken } from "./types";

const TOP_LIMIT = 5;

function compareNullableDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function pctToneClass(value: number | null): string | undefined {
  const tone = pctTone(value);
  return tone === "up"
    ? styles["discoverUp"]
    : tone === "down"
      ? styles["discoverDown"]
      : styles["discoverFlat"];
}

function TokenDiscoverCard({
  title,
  moreLabel,
  moreHref,
  tokens,
  loading,
  emptyText,
}: {
  readonly title: string;
  readonly moreLabel: string;
  readonly moreHref: string;
  readonly tokens: readonly UniverseTokenWire[];
  readonly loading: boolean;
  readonly emptyText: string;
}) {
  return (
    <div className={styles["discoverCard"]}>
      <div className={styles["discoverHead"]}>
        <h3 className={styles["discoverTitle"]}>{title}</h3>
        <Link href={moreHref} className={styles["discoverMore"]}>
          {moreLabel}
        </Link>
      </div>
      {tokens.length === 0 ? (
        <p className={styles["emptyInline"]}>{loading ? "Loading…" : emptyText}</p>
      ) : (
        <ul className={styles["discoverList"]}>
          {tokens.map((token) => (
            <li key={token.mint}>
              <Link href={universeTokenHref(token)} className={styles["discoverRow"]}>
                <span className={styles["discoverId"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={22}
                  />
                  <span className={styles["discoverNames"]}>
                    <span className={styles["discoverSym"]}>{token.symbol}</span>
                    <span className={styles["discoverSub"]}>{token.name}</span>
                  </span>
                </span>
                <span className={styles["discoverNums"]}>
                  <span className={styles["discoverPrice"]}>{formatUsd(token.priceUsd)}</span>
                  <span className={cx(styles["discoverPct"], pctToneClass(token.change24hPct))}>
                    {formatSignedPct(token.change24hPct)}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface MarketsDiscoverStripProps {
  readonly universe: TokenUniverseWire | null;
  readonly newTokens: readonly LaunchpadToken[] | null;
  readonly loadingUniverse: boolean;
  readonly loadingNew: boolean;
  readonly nowMs: number;
}

/** Compact 3-column Discover section (`#discover`): Trending, Hot, and New Solana tokens. */
export function MarketsDiscoverStrip({
  universe,
  newTokens,
  loadingUniverse,
  loadingNew,
  nowMs,
}: MarketsDiscoverStripProps) {
  const { trending, hot, universeByMint } = useMemo(() => {
    const all = universe?.tokens ?? [];
    const byMint = new Map<string, UniverseTokenWire>(all.map((t) => [t.mint, t]));
    const nonStables = all.filter((t) => inferTokenCategory(t.symbol, t.name) !== "stable");
    const pool = nonStables.length > 0 ? nonStables : all;

    const topTrending = [...pool]
      .sort(
        (a, b) =>
          compareNullableDesc(a.volume24hUsd, b.volume24hUsd) || a.symbol.localeCompare(b.symbol),
      )
      .slice(0, TOP_LIMIT);

    const positive = pool.filter(
      (t) => t.change24hPct !== null && Number.isFinite(t.change24hPct) && t.change24hPct > 0,
    );
    const hotPool = positive.length > 0 ? positive : pool;
    const topHot = [...hotPool]
      .sort(
        (a, b) =>
          compareNullableDesc(a.change24hPct, b.change24hPct) || a.symbol.localeCompare(b.symbol),
      )
      .slice(0, TOP_LIMIT);

    return { trending: topTrending, hot: topHot, universeByMint: byMint };
  }, [universe]);

  const topNew = (newTokens ?? []).slice(0, TOP_LIMIT);

  return (
    <section
      id="discover"
      className={cx(styles["section"], styles["anchorSection"])}
      aria-labelledby="discover-heading"
    >
      <h2 id="discover-heading" className={styles["srOnly"]}>
        Discover
      </h2>

      <div className={styles["discoverGrid"]}>
        <TokenDiscoverCard
          title="Trending"
          moreLabel="All trending →"
          moreHref="/explore?tab=rankings#trending"
          tokens={trending}
          loading={loadingUniverse}
          emptyText="No trending tokens available right now."
        />

        <TokenDiscoverCard
          title="Hot"
          moreLabel="All hot →"
          moreHref="/explore?tab=rankings#gainers"
          tokens={hot}
          loading={loadingUniverse}
          emptyText="No hot movers available right now."
        />

        <div className={styles["discoverCard"]}>
          <div className={styles["discoverHead"]}>
            <h3 className={styles["discoverTitle"]}>New</h3>
            <Link href="/new-tokens" className={styles["discoverMore"]}>
              All new →
            </Link>
          </div>
          {topNew.length === 0 ? (
            <p className={styles["emptyInline"]}>
              {loadingNew ? "Loading…" : "No newly discovered Solana pools right now."}
            </p>
          ) : (
            <ul className={styles["discoverList"]}>
              {topNew.map((token) => {
                const indexed = universeByMint.get(token.mint);
                const href =
                  indexed !== undefined
                    ? `/t/${encodeURIComponent(indexed.tier === "reviewed" ? indexed.symbol : indexed.mint)}`
                    : "/new-tokens";
                const metaLine =
                  token.liquidityUsd !== null
                    ? `Liq ${formatCompact(token.liquidityUsd)}`
                    : formatRelativeAge(token.createdAt, nowMs);
                return (
                  <li key={`${token.mint}-${token.poolAddress}`}>
                    <Link href={href} className={styles["discoverRow"]}>
                      <span className={styles["discoverId"]}>
                        <TokenLogo
                          url={indexed?.logoUrl ?? null}
                          mint={token.mint}
                          symbol={token.symbol}
                          size={22}
                        />
                        <span className={styles["discoverNames"]}>
                          <span className={styles["discoverSym"]}>{token.symbol}</span>
                          <span className={styles["discoverSub"]}>
                            {token.dex ?? shortAddress(token.mint)}
                          </span>
                        </span>
                      </span>
                      <span className={styles["discoverNums"]}>
                        <span className={styles["discoverPrice"]}>
                          {formatDecimalUsd(token.priceUsd)}
                        </span>
                        <span className={styles["discoverSubNum"]}>{metaLine}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
