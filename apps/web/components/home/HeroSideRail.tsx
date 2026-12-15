"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { type EnrichedToken, formatCompact, formatCompactCount } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import type { LaunchpadToken } from "../markets/types";
import type { HighlightFeedId } from "../pages/ExploreFeedCards";
import { ExploreFeedModal } from "../pages/ExploreFeedModal";
import { LaunchpadResearchDrawer } from "../pages/LaunchpadResearchDrawer";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./HeroSpotlight.module.css";
import { DropIcon, HoldersIcon, selectTopGainersTop5, useLiveNewTokens } from "./TopDiscoverStrip";

const FALLBACK_HOT_SYMBOLS = ["ETH", "SOL", "ZEC", "HYPE", "CBBTC"] as const;
const TOP_LIMIT = 3;

const RAIL_ICON_PATHS = {
  trending:
    "M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z",
  gainers: "M16 6l2.3 2.3-4.9 4.9-4-4L2 16.6 3.4 18l6-6 4 4 6.3-6.3L22 12V6z",
  new: "M12 2.5 14.4 9l6.6 2.4-6.6 2.4L12 20.5l-2.4-6.7L3 11.4 9.6 9 12 2.5z",
} as const;
const RAIL_ICON_CLS = {
  trending: styles["hotHeadIcon"],
  gainers: styles["gainersHeadIcon"],
  new: styles["newHeadIcon"],
} as const;

/** Picks top 3 non-stable tokens by 24h volume, falling back to flagship symbols before load. */
export function selectHotTokens(tokens: readonly EnrichedToken[]): EnrichedToken[] {
  const nonStables = tokens.filter((t) => t.category !== "stable");
  const withVol = nonStables.filter((t) => t.volume24hUsd !== null && t.volume24hUsd > 0);
  if (withVol.length >= TOP_LIMIT) {
    return [...withVol]
      .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
      .slice(0, TOP_LIMIT);
  }
  const picked = FALLBACK_HOT_SYMBOLS.flatMap((sym) => {
    const m = nonStables.find((t) => t.symbol.toUpperCase() === sym);
    return m ? [m] : [];
  });
  for (const t of nonStables) {
    if (picked.length >= TOP_LIMIT) break;
    if (!picked.some((p) => p.mint === t.mint)) picked.push(t);
  }
  return picked.slice(0, TOP_LIMIT);
}

function RailSection(p: {
  id: string;
  kind: keyof typeof RAIL_ICON_PATHS;
  title: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section className={styles["railSection"]} aria-labelledby={p.id}>
      <button
        type="button"
        className={styles["hotHead"]}
        aria-label={`Expand ${p.title} top 10`}
        onClick={p.onOpen}
      >
        <span className={styles["hotHeadLeft"]}>
          <svg
            className={RAIL_ICON_CLS[p.kind]}
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d={RAIL_ICON_PATHS[p.kind]} />
          </svg>
          <h2 id={p.id} className={styles["hotTitle"]}>
            {p.title}
          </h2>
        </span>
        <span className={styles["hotMore"]} aria-hidden="true">
          More ›
        </span>
      </button>
      <div className={styles["railCard"]}>{p.children}</div>
    </section>
  );
}

function RailRow(p: {
  rank: number;
  href: string;
  url: string | null;
  mint: string;
  symbol: string;
  label?: string;
  right: ReactNode;
}) {
  return (
    <Link href={p.href} className={styles["railRow"]} prefetch={false}>
      <span className={styles["hotToken"]}>
        <span className={styles["railRank"]}>{p.rank}</span>
        <TokenLogo url={p.url} mint={p.mint} symbol={p.symbol} size={28} />
        <span className={styles["hotSym"]}>{p.label ?? p.symbol}</span>
      </span>
      <span className={styles["railRight"]}>{p.right}</span>
    </Link>
  );
}

export interface HeroSideRailProps {
  readonly tokens: readonly EnrichedToken[];
  readonly initialNewTokens?: readonly LaunchpadToken[] | null;
}

function ReviewedRail(p: {
  id: string;
  kind: "trending" | "gainers";
  title: string;
  rows: readonly EnrichedToken[];
  onOpen: () => void;
  renderRight: (t: EnrichedToken) => ReactNode;
}) {
  return (
    <RailSection id={p.id} kind={p.kind} title={p.title} onOpen={p.onOpen}>
      <ol className={styles["railList"]}>
        {p.rows.map((t, idx) => (
          <li key={t.mint}>
            <RailRow
              rank={idx + 1}
              href={tokenPath(t.symbol)}
              url={t.logoUrl}
              mint={t.mint}
              symbol={t.symbol}
              right={p.renderRight(t)}
            />
          </li>
        ))}
      </ol>
    </RailSection>
  );
}

/** Right-column Hero rail stacking Trending, Top Gainers, and Newly Listed cards (zero dividers). */
export function HeroSideRail({ tokens, initialNewTokens }: HeroSideRailProps) {
  const { tokens: liveNew, loading: loadingNew } = useLiveNewTokens(initialNewTokens);
  const [modalFeed, setModalFeed] = useState<HighlightFeedId | null>(null);
  const [inspected, setInspected] = useState<LaunchpadToken | null>(null);
  const { trending, gainers, byMint } = useMemo(
    () => ({
      trending: selectHotTokens(tokens),
      gainers: selectTopGainersTop5(tokens).slice(0, TOP_LIMIT),
      byMint: new Map<string, EnrichedToken>(tokens.map((t) => [t.mint, t])),
    }),
    [tokens],
  );
  const newRows = (liveNew ?? []).slice(0, TOP_LIMIT);
  const flame = (
    <svg
      className={styles["flameIcon"]}
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
    </svg>
  );

  return (
    <>
      <aside className={styles["rail"]} aria-label="Market highlights">
        <ReviewedRail
          id="trending-tokens-title"
          kind="trending"
          title="Trending"
          rows={trending}
          onOpen={() => setModalFeed("trending")}
          renderRight={(t) => (
            <>
              <span className={styles["hotVol"]}>
                {t.volume24hUsd !== null ? `${formatCompact(t.volume24hUsd)} vol` : "—"}
              </span>
              {flame}
            </>
          )}
        />
        <ReviewedRail
          id="gainers-tokens-title"
          kind="gainers"
          title="Top Gainers"
          rows={gainers}
          onOpen={() => setModalFeed("gainers")}
          renderRight={(t) => (
            <ChangeBadge
              value={t.change24hPct}
              variant="arrow"
              className={styles["railChange"] ?? ""}
            />
          )}
        />
        <RailSection
          id="new-tokens-title"
          kind="new"
          title="Newly Listed"
          onOpen={() => setModalFeed("new")}
        >
          {newRows.length === 0 ? (
            <div className={styles["railEmpty"]}>
              <p className={styles["railEmptyText"]}>
                {loadingNew
                  ? "Scanning newly created Solana pools…"
                  : "Live launchpad scanner updates as new pools open."}
              </p>
              <Link href="/new-tokens" className={styles["railEmptyLink"]}>
                Open new-tokens scanner →
              </Link>
            </div>
          ) : (
            <ol className={styles["railList"]}>
              {newRows.map((tok, idx) => {
                const rev = byMint.get(tok.mint);
                return (
                  <li key={`${tok.mint}-${tok.poolAddress}`}>
                    <RailRow
                      rank={idx + 1}
                      href={rev ? tokenPath(rev.symbol) : "/new-tokens"}
                      url={rev?.logoUrl ?? null}
                      mint={tok.mint}
                      symbol={tok.symbol}
                      label={rev?.symbol ?? (tok.symbol.trim() || tok.name)}
                      right={
                        <>
                          <span className={styles["metricChip"]} title="Holders">
                            <HoldersIcon className={styles["metricIcon"] ?? ""} />
                            <span>{formatCompactCount(tok.holders ?? rev?.holders ?? null)}</span>
                          </span>
                          <span className={styles["metricChip"]} title="Liquidity">
                            <DropIcon className={styles["metricIcon"] ?? ""} />
                            <span>{formatCompact(tok.liquidityUsd)}</span>
                          </span>
                        </>
                      }
                    />
                  </li>
                );
              })}
            </ol>
          )}
        </RailSection>
      </aside>
      <ExploreFeedModal
        feed={modalFeed}
        tokens={tokens}
        newTokens={liveNew ?? []}
        verifiedOnly={false}
        onClose={() => setModalFeed(null)}
        onInspectSafety={(tok) => {
          setModalFeed(null);
          setInspected(tok);
        }}
      />
      <LaunchpadResearchDrawer token={inspected} onClose={() => setInspected(null)} />
    </>
  );
}
