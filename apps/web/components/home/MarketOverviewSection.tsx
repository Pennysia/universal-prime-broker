"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthBreadth,
  type MarketHealthWire,
  pctTone,
} from "../markets/health-types";
import {
  getCachedGlobalHealth,
  loadGlobalHealth,
  MarketHealthPreviewMap,
} from "./extras/MarketHealthPreviewMap";
import type { HeroIntelligenceData } from "./HeroIntelCards";
import { MarketNewsPanel } from "./MarketNewsPanel";
import styles from "./MarketOverviewSection.module.css";

const toneClass = (v: number | null | undefined): string | undefined => {
  const t = pctTone(v);
  return t === "up" ? styles["toneUp"] : t === "down" ? styles["toneDown"] : styles["toneFlat"];
};

function HealthFooter({ breadth }: { readonly breadth: HealthBreadth | null }) {
  const up = breadth?.upCount ?? 0;
  const down = breadth?.downCount ?? 0;
  const total = breadth !== null ? up + down : 0;
  const upW = total > 0 ? Math.max(0, Math.min(100, (up / total) * 100)) : 0;
  const downW = total > 0 ? Math.max(0, 100 - upW) : 0;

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
      <svg
        className={styles["breadthSvg"]}
        viewBox="0 0 100 5"
        preserveAspectRatio="none"
        role="img"
        aria-label={
          breadth !== null ? `${up} advancing versus ${down} declining` : "Market breadth"
        }
      >
        <defs>
          <clipPath id="mos-breadth-clip">
            <rect x={0} y={0} width={100} height={5} rx={2.5} />
          </clipPath>
        </defs>
        <g clipPath="url(#mos-breadth-clip)">
          <rect x={0} y={0} width={100} height={5} className={styles["svgTrack"]} />
          {upW > 0 ? <rect x={0} y={0} width={upW} height={5} className={styles["svgUp"]} /> : null}
          {downW > 0 ? (
            <rect x={upW} y={0} width={downW} height={5} className={styles["svgDown"]} />
          ) : null}
        </g>
      </svg>
      <span className={styles["breadthTotal"]}>
        {breadth !== null ? `${breadth.totalCount.toLocaleString("en-US")} assets` : "—"}
      </span>
    </div>
  );
}

export interface MarketOverviewSectionProps {
  readonly tokens: readonly EnrichedToken[];
  readonly intelligence?: HeroIntelligenceData | null;
  /** Optional preloaded global health payload for deterministic rendering and tests. */
  readonly initialHealth?: MarketHealthWire | null;
}

/** Combined 2-column homepage overview pairing live Market Health treemap with swipeable News. */
export function MarketOverviewSection({
  tokens,
  intelligence = null,
  initialHealth,
}: MarketOverviewSectionProps) {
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

  const liveHealth = health !== null && health.source !== null ? health : null;
  const benchmarks = (liveHealth?.benchmarks ?? []).slice(0, 3);

  return (
    <section className={styles["section"]} aria-label="Market overview">
      <div className={styles["grid"]}>
        <div className={styles["col"]}>
          <div className={styles["colHead"]}>
            <h2 id="market-health-heading" className={styles["sectionTitle"]}>
              Market health.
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
              <Link href="/markets" className={styles["sectionBtn"]} prefetch={false}>
                Full market →
              </Link>
            </div>
          </div>

          <div className={styles["panel"]} aria-busy={loading || undefined}>
            <Link href="/markets" className={styles["mapLink"]} prefetch={false}>
              <div className={styles["mapWrap"]}>
                <MarketHealthPreviewMap groups={liveHealth?.mapGroups ?? []} />
              </div>
            </Link>
            <HealthFooter breadth={liveHealth?.breadth ?? null} />
          </div>
        </div>

        <MarketNewsPanel tokens={tokens} intelligence={intelligence} />
      </div>
    </section>
  );
}
