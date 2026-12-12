"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type EnrichedToken, formatCompact, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { formatDecimalUsd } from "../markets/markets-model";
import type { LaunchpadToken, NewTokensResponse } from "../markets/types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { formatRelativeAge } from "./HeroIntelCards";
import styles from "./TopDiscoverStrip.module.css";

const TOP_LIMIT = 5;
const NEW_CACHE_MS = 60_000;

let cachedNew: { readonly tokens: readonly LaunchpadToken[]; readonly fetchedAt: number } | null =
  null;
let newInFlight: Promise<readonly LaunchpadToken[] | null> | null = null;

function isNewTokensPayload(value: unknown): value is NewTokensResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Record<string, unknown>)["tokens"])
  );
}

function loadNewTokens(): Promise<readonly LaunchpadToken[] | null> {
  if (cachedNew !== null && Date.now() - cachedNew.fetchedAt < NEW_CACHE_MS) {
    return Promise.resolve(cachedNew.tokens);
  }
  if (newInFlight !== null) return newInFlight;
  newInFlight = fetch("/api/v1/new-tokens?filter=all", {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body: unknown = await res.json();
      if (!isNewTokensPayload(body)) return null;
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

/** Top 5 reviewed tokens ranked by 24h volume descending (matching `/category/trending`). */
export function selectTrendingTop5(tokens: readonly EnrichedToken[]): readonly EnrichedToken[] {
  return [...tokens]
    .sort(
      (a, b) =>
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        compareNullableDesc(a.marketCapUsd, b.marketCapUsd) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, TOP_LIMIT);
}

/** Top 5 non-stable tokens ranked by largest 24h absolute move, failing back to volume before prices load. */
export function selectHotTop5(tokens: readonly EnrichedToken[]): readonly EnrichedToken[] {
  const nonStable = tokens.filter((t) => t.category !== "stable");
  const moved = nonStable
    .filter((t) => t.change24hPct !== null)
    .sort(
      (a, b) =>
        Math.abs(b.change24hPct ?? 0) - Math.abs(a.change24hPct ?? 0) ||
        compareNullableDesc(a.volume24hUsd, b.volume24hUsd) ||
        a.symbol.localeCompare(b.symbol),
    );
  if (moved.length >= TOP_LIMIT) return moved.slice(0, TOP_LIMIT);
  const picked = new Set(moved.map((t) => t.mint));
  const fallback = nonStable
    .filter((t) => !picked.has(t.mint))
    .sort((a, b) => compareNullableDesc(a.volume24hUsd, b.volume24hUsd));
  return [...moved, ...fallback].slice(0, TOP_LIMIT);
}

const ICON_PATHS = {
  trending:
    "M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z",
  hot: "M13.2 2 4.5 13.4h6.1L9.8 22l9.7-11.8h-6.2L13.2 2z",
  new: "M12 2.5 14.4 9l6.6 2.4-6.6 2.4L12 20.5l-2.4-6.7L3 11.4 9.6 9 12 2.5z",
} as const;
const ICON_CLS = {
  trending: styles["iconTrending"],
  hot: styles["iconHot"],
  new: styles["iconNew"],
} as const;

function CardIcon({ kind }: { readonly kind: keyof typeof ICON_PATHS }) {
  return (
    <svg
      className={cx(styles["headIcon"], ICON_CLS[kind])}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[kind]} />
    </svg>
  );
}

function ReviewedDiscoverCard({
  title,
  href,
  iconKind,
  rows,
}: {
  readonly title: string;
  readonly href: string;
  readonly iconKind: "trending" | "hot";
  readonly rows: readonly EnrichedToken[];
}) {
  return (
    <div className={styles["col"]}>
      <Link href={href} className={styles["headLink"]}>
        <CardIcon kind={iconKind} />
        <span>{title}</span>
        <span className={styles["chev"]} aria-hidden="true">
          ›
        </span>
      </Link>
      <article className={styles["card"]}>
        <ul className={styles["list"]}>
          {rows.map((token) => (
            <li key={token.mint}>
              <Link href={tokenPath(token.symbol)} className={styles["row"]}>
                <span className={styles["left"]}>
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={24}
                  />
                  <span className={styles["name"]}>{token.name}</span>
                </span>
                <span className={styles["right"]}>
                  <span className={styles["price"]}>{formatUsd(token.priceUsd)}</span>
                  <ChangeBadge
                    value={token.change24hPct}
                    variant="arrow"
                    className={styles["change"] ?? ""}
                  />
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
  readonly nowMs?: number;
}

/** 3-card discovery strip (Trending, Hot, New — top 5 each) rendered below HeroSpotlight. */
export function TopDiscoverStrip({ tokens, initialNewTokens, nowMs }: TopDiscoverStripProps) {
  const [liveNew, setLiveNew] = useState<readonly LaunchpadToken[] | null>(() =>
    initialNewTokens !== undefined ? initialNewTokens : (cachedNew?.tokens ?? null),
  );
  const [loadingNew, setLoadingNew] = useState(
    () => initialNewTokens === undefined && cachedNew === null,
  );

  useEffect(() => {
    if (initialNewTokens !== undefined) return;
    let active = true;
    void loadNewTokens().then((rows) => {
      if (!active) return;
      if (rows !== null) setLiveNew(rows);
      setLoadingNew(false);
    });
    return () => {
      active = false;
    };
  }, [initialNewTokens]);

  const { trending, hot, byMint } = useMemo(
    () => ({
      trending: selectTrendingTop5(tokens),
      hot: selectHotTop5(tokens),
      byMint: new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t])),
    }),
    [tokens],
  );

  const newRows = (liveNew ?? []).slice(0, TOP_LIMIT);

  return (
    <section className={styles["strip"]} aria-label="Discover markets">
      <div className={styles["grid"]}>
        <ReviewedDiscoverCard
          title="Trending"
          href="/category/trending"
          iconKind="trending"
          rows={trending}
        />
        <ReviewedDiscoverCard title="Hot" href="/category/hot" iconKind="hot" rows={hot} />
        <div className={styles["col"]}>
          <Link href="/new-tokens" className={styles["headLink"]}>
            <CardIcon kind="new" />
            <span>New</span>
            <span className={styles["chev"]} aria-hidden="true">
              ›
            </span>
          </Link>
          <article className={styles["card"]}>
            {newRows.length === 0 ? (
              <div className={styles["emptyBox"]}>
                <p className={styles["emptyText"]}>
                  {loadingNew
                    ? "Scanning newly created Solana pools…"
                    : "Live launchpad scanner updates as new pools open."}
                </p>
                <Link href="/new-tokens" className={styles["emptyLink"]}>
                  Open new-tokens scanner →
                </Link>
              </div>
            ) : (
              <ul className={styles["list"]}>
                {newRows.map((tok) => {
                  const reviewed = byMint.get(tok.mint);
                  const href = reviewed ? tokenPath(reviewed.symbol) : "/new-tokens";
                  const label = tok.name.trim() || tok.symbol;
                  const refMs = nowMs ?? tok.observedAt;
                  const age = formatRelativeAge(tok.createdAt, refMs);
                  const meta =
                    tok.liquidityUsd !== null
                      ? `Liq ${formatCompact(tok.liquidityUsd)}`
                      : age || "—";
                  return (
                    <li key={`${tok.mint}-${tok.poolAddress}`}>
                      <Link href={href} className={styles["row"]}>
                        <span className={styles["left"]}>
                          <TokenLogo
                            url={reviewed?.logoUrl ?? null}
                            mint={tok.mint}
                            symbol={tok.symbol}
                            size={24}
                          />
                          <span className={styles["name"]}>{label}</span>
                        </span>
                        <span className={styles["right"]}>
                          <span className={styles["price"]}>{formatDecimalUsd(tok.priceUsd)}</span>
                          <span className={styles["subMeta"]}>{meta}</span>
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
