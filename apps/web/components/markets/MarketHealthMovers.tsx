"use client";

import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import exploreStyles from "../pages/ExploreFeedCards.module.css";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { type HealthMoverRow, type MarketHealthScope, scopeLabel } from "./health-types";
import styles from "./MarketHealthTerminal.module.css";

const ICON_PATHS = {
  gainers: "M16 6l2.3 2.3-4.9 4.9-4-4L2 16.6 3.4 18l6-6 4 4 6.3-6.3L22 12V6z",
  losers: "M16 18l2.3-2.3-4.9-4.9-4 4L2 7.4 3.4 6l6 6 4-4 6.3 6.3L22 12v6z",
  trending:
    "M12.7 2.4c.5 3.1-1.3 5-2.6 6.4-1.2 1.2-2.1 2.4-2.1 4.1 0 2.3 1.8 4.1 4 4.1s4-1.8 4-4.1c0-1.1-.4-2.1-1.1-3 .9.4 2.6 1.8 2.6 4.7 0 3.7-2.9 6.9-6.5 6.9S4.5 18.6 4.5 14.5c0-3.7 2.5-6.6 5.2-9 1.1-1 2.2-2 3-3.1z",
} as const;

const ICON_CLASSES = {
  gainers: exploreStyles["icoGainers"],
  losers: exploreStyles["icoLosers"],
  trending: exploreStyles["icoTrending"],
} as const;

const FLAME_SVG = (
  <svg
    className={exploreStyles["flameIcon"]}
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M12.5 2.2c.7 3.4 3.4 5.5 5 7.7 1.2 1.7 2 3.6 2 5.5a7.5 7.5 0 0 1-15 0c0-2.6 1.2-4.8 2.8-6.4.1 1.9.8 3.2 2.1 3.8-.5-3.9.9-7.5 3.1-10.6Z" />
  </svg>
);

function MoverCard({
  id,
  kind,
  title,
  scopeTag,
  mode,
  rows,
  loading,
}: {
  readonly id: string;
  readonly kind: keyof typeof ICON_PATHS;
  readonly title: string;
  readonly scopeTag: string;
  readonly mode: "change" | "volume";
  readonly rows: readonly HealthMoverRow[];
  readonly loading: boolean;
}) {
  const visible = rows.slice(0, 5);
  const rankingsHref = `/explore?tab=rankings#${kind}`;
  return (
    <section className={exploreStyles["card"]} aria-labelledby={id}>
      <Link
        href={rankingsHref}
        className={exploreStyles["cardBgTrigger"]}
        aria-label={`View ${title} rankings`}
        prefetch={false}
      />
      <div className={exploreStyles["cardHead"]}>
        <span className={exploreStyles["headLeft"]}>
          <svg
            className={cx(exploreStyles["headIcon"], ICON_CLASSES[kind])}
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d={ICON_PATHS[kind]} />
          </svg>
          <h2 id={id} className={exploreStyles["cardTitle"]}>
            {title}
          </h2>
          <span className={styles["cardHint"]}>{scopeTag}</span>
        </span>
        <span className={exploreStyles["expandHint"]} aria-hidden="true">
          More ›
        </span>
      </div>

      {visible.length === 0 ? (
        <div className={exploreStyles["empty"]}>
          {loading ? "Loading…" : `No ${title.toLowerCase()} returned right now.`}
        </div>
      ) : (
        <ol className={exploreStyles["list"]}>
          {visible.map((row) => {
            const inner = (
              <>
                <span className={exploreStyles["tokenCell"]}>
                  <TokenLogo url={row.logoUrl} mint={row.id} symbol={row.symbol} size={28} />
                  <span className={exploreStyles["sym"]}>{row.symbol}</span>
                </span>
                <span className={exploreStyles["right"]}>
                  {mode === "change" ? (
                    <ChangeBadge
                      value={row.change24hPct}
                      variant="arrow"
                      className={exploreStyles["change"] ?? ""}
                    />
                  ) : (
                    <>
                      <span className={exploreStyles["volVal"]}>
                        {row.volume24hUsd !== null ? `${formatCompact(row.volume24hUsd)} vol` : "—"}
                      </span>
                      {FLAME_SVG}
                    </>
                  )}
                </span>
              </>
            );
            return (
              <li key={row.id}>
                {row.tradeHref !== null ? (
                  <Link href={row.tradeHref} className={exploreStyles["row"]} prefetch={false}>
                    {inner}
                  </Link>
                ) : (
                  <div className={exploreStyles["row"]}>{inner}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export interface MarketHealthMoversProps {
  readonly scope?: MarketHealthScope;
  readonly submarketName?: string | null;
  readonly gainers: readonly HealthMoverRow[];
  readonly losers: readonly HealthMoverRow[];
  readonly mostActive: readonly HealthMoverRow[];
  readonly loading: boolean;
  readonly onSeeAllUniverse?: (() => void) | undefined;
}

/** Bottom 3-up Explore-styled cards: Top Gainers, Top Losers, and Most Active linking to `/explore?tab=rankings`. */
export function MarketHealthMovers({
  scope = "solana",
  submarketName = null,
  gainers,
  losers,
  mostActive,
  loading,
}: MarketHealthMoversProps) {
  const scopeTag = submarketName ?? scopeLabel(scope);
  return (
    <div className={styles["bottomGrid"]}>
      <MoverCard
        id="mh-gainers-h"
        kind="gainers"
        title="Top Gainers"
        scopeTag={scopeTag}
        mode="change"
        rows={gainers}
        loading={loading}
      />
      <MoverCard
        id="mh-losers-h"
        kind="losers"
        title="Top Losers"
        scopeTag={scopeTag}
        mode="change"
        rows={losers}
        loading={loading}
      />
      <MoverCard
        id="mh-active-h"
        kind="trending"
        title="Most Active"
        scopeTag={scopeTag}
        mode="volume"
        rows={mostActive}
        loading={loading}
      />
    </div>
  );
}
