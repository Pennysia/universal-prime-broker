"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { type EnrichedToken, formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthBreadth,
  type MarketHealthWire,
  pctTone,
} from "../markets/health-types";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { buildCategoryRows, type CategoryPanelRow } from "./extras/category-panels";
import {
  getCachedGlobalHealth,
  loadGlobalHealth,
  MarketHealthPreviewMap,
} from "./extras/MarketHealthPreviewMap";
import styles from "./MarketOverviewSection.module.css";

const toneClass = (v: number | null | undefined): string | undefined => {
  const t = pctTone(v);
  return t === "up" ? styles["toneUp"] : t === "down" ? styles["toneDown"] : styles["toneFlat"];
};

function BreadthBar({
  up,
  down,
  clipId,
  className,
  label,
}: {
  readonly up: number;
  readonly down: number;
  readonly clipId: string;
  readonly className?: string | undefined;
  readonly label: string;
}) {
  const total = up + down;
  const upW = total > 0 ? Math.max(0, Math.min(100, (up / total) * 100)) : 0;
  const downW = total > 0 ? Math.max(0, 100 - upW) : 0;
  return (
    <svg
      className={className}
      viewBox="0 0 100 5"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={100} height={5} rx={2.5} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x={0} y={0} width={100} height={5} className={styles["svgTrack"]} />
        {upW > 0 ? <rect x={0} y={0} width={upW} height={5} className={styles["svgUp"]} /> : null}
        {downW > 0 ? (
          <rect x={upW} y={0} width={downW} height={5} className={styles["svgDown"]} />
        ) : null}
      </g>
    </svg>
  );
}

function HealthFooter({ breadth }: { readonly breadth: HealthBreadth | null }) {
  const up = breadth?.upCount ?? 0;
  const down = breadth?.downCount ?? 0;
  return (
    <div className={styles["healthFoot"]}>
      <div className={styles["breadthStats"]}>
        <span className={styles["breadthLabel"]}>Breadth</span>
        <span className={styles["breadthPair"]}>
          <span className={cx(styles["breadthNum"], styles["toneUp"])}>
            {breadth !== null ? up.toLocaleString("en-US") : "—"}
          </span>
          <span className={styles["breadthWord"]}>up</span>
        </span>
        <span className={styles["breadthPair"]}>
          <span className={cx(styles["breadthNum"], styles["toneDown"])}>
            {breadth !== null ? down.toLocaleString("en-US") : "—"}
          </span>
          <span className={styles["breadthWord"]}>down</span>
        </span>
      </div>
      <BreadthBar
        up={breadth !== null ? up : 0}
        down={breadth !== null ? down : 0}
        clipId="mos-breadth-clip"
        className={styles["breadthSvg"]}
        label={breadth !== null ? `${up} advancing versus ${down} declining` : "Market breadth"}
      />
      <span className={styles["breadthTotal"]}>
        {breadth !== null ? `${breadth.totalCount.toLocaleString("en-US")} assets` : "—"}
      </span>
    </div>
  );
}

function CategoryRow({ row }: { readonly row: CategoryPanelRow }) {
  const activeCount = row.up + row.down;
  return (
    <Link href={row.href} className={styles["catRow"]} prefetch={false}>
      <span className={styles["catId"]}>
        <span className={styles["logoStack"]} aria-hidden="true">
          {row.leaders.slice(0, 3).map((leader) => (
            <span key={leader.mint} className={styles["logoItem"]}>
              <TokenLogo url={leader.logoUrl} mint={leader.mint} symbol={leader.symbol} size={18} />
            </span>
          ))}
        </span>
        <span className={styles["catLabel"]}>{row.label}</span>
        <span className={styles["catCount"]}>{row.members.length}</span>
      </span>

      <span className={styles["catHealth"]}>
        <BreadthBar
          up={row.up}
          down={row.down}
          clipId={`mos-cat-${row.id}`}
          className={styles["catBarSvg"]}
          label={
            activeCount > 0
              ? `${row.label}: ${row.up} up, ${row.down} down`
              : `${row.label} health unavailable`
          }
        />
        <span className={styles["catRatio"]}>
          {activeCount > 0 ? `${row.up}/${row.down}` : "—"}
        </span>
      </span>

      <span className={styles["catMcap"]}>{formatCompact(row.marketCap)}</span>
      <span className={styles["catChange"]}>
        <ChangeBadge value={row.change24h} variant="arrow" className={styles["change"] ?? ""} />
      </span>
      <span className={styles["catChev"]} aria-hidden="true">
        ›
      </span>
    </Link>
  );
}

export interface MarketOverviewSectionProps {
  readonly tokens: readonly EnrichedToken[];
  /** Optional preloaded global health payload for deterministic rendering and tests. */
  readonly initialHealth?: MarketHealthWire | null;
}

/** Combined 2-column homepage overview pairing live Market Health treemap with clickable Categories. */
export function MarketOverviewSection({ tokens, initialHealth }: MarketOverviewSectionProps) {
  const controlled = initialHealth !== undefined;
  const [health, setHealth] = useState<MarketHealthWire | null>(() =>
    controlled ? initialHealth : getCachedGlobalHealth(),
  );
  const [loading, setLoading] = useState(() => !controlled && getCachedGlobalHealth() === null);

  useEffect(() => {
    if (controlled) {
      setHealth(initialHealth);
      setLoading(false);
      return;
    }
    let active = true;
    void loadGlobalHealth().then((next) => {
      if (!active) return;
      if (next !== null) setHealth(next);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [controlled, initialHealth]);

  const rows = useMemo(() => buildCategoryRows(tokens), [tokens]);
  const liveHealth = health !== null && health.source !== null ? health : null;
  const benchmarks = (liveHealth?.benchmarks ?? []).slice(0, 3);

  return (
    <section className={styles["section"]} aria-label="Market overview">
      <div className={styles["grid"]}>
        <div className={styles["panel"]} aria-busy={loading || undefined}>
          <div className={styles["panelHead"]}>
            <h2 id="market-health-heading" className={styles["panelTitle"]}>
              Market health
            </h2>
            <div className={styles["headRight"]}>
              {benchmarks.length > 0 ? (
                <ul className={styles["benchmarks"]} aria-label="Major benchmarks">
                  {benchmarks.map((b, i) => (
                    <li key={b.id} className={styles["benchItem"]}>
                      {i > 0 ? (
                        <span className={styles["benchSep"]} aria-hidden="true">
                          ·
                        </span>
                      ) : null}
                      <span className={styles["benchSym"]}>{b.symbol}</span>
                      <span className={cx(styles["benchPct"], toneClass(b.change24hPct))}>
                        {formatSignedPct(b.change24hPct)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Link href="/markets" className={styles["headBtn"]} prefetch={false}>
                Full market →
              </Link>
            </div>
          </div>

          <Link href="/markets" className={styles["mapLink"]} prefetch={false}>
            <div className={styles["mapWrap"]}>
              <MarketHealthPreviewMap groups={liveHealth?.mapGroups ?? []} />
            </div>
          </Link>

          <HealthFooter breadth={liveHealth?.breadth ?? null} />
        </div>

        <div className={styles["panel"]}>
          <div className={styles["panelHead"]}>
            <h2 id="categories-heading" className={styles["panelTitle"]}>
              Categories
            </h2>
            <Link href="/markets#universe" className={styles["headBtn"]} prefetch={false}>
              View all →
            </Link>
          </div>

          <div className={styles["catHead"]} aria-hidden="true">
            <span>Category</span>
            <span className={styles["catHealthCol"]}>Health</span>
            <span className={styles["numHead"]}>MCap</span>
            <span className={styles["numHead"]}>24h</span>
            <span />
          </div>

          <div className={styles["catList"]}>
            {rows.map((row) => (
              <CategoryRow key={row.id} row={row} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
