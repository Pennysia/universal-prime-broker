"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthBreadth,
  type HealthSectorRow,
  type MarketHealthWire,
  pctTone,
  sectorBarScaleMax,
  shortSectorLabel,
} from "../markets/health-types";
import {
  getCachedGlobalHealth,
  loadGlobalHealth,
  MarketHealthPreviewMap,
  topPreviewSectors,
} from "./extras/MarketHealthPreviewMap";
import styles from "./MarketHealthPreview.module.css";

const BAR_HALF = 50;

const toneClass = (v: number | null | undefined): string | undefined => {
  const t = pctTone(v);
  return t === "up" ? styles["toneUp"] : t === "down" ? styles["toneDown"] : styles["toneFlat"];
};

function BreadthBlock({ breadth }: { readonly breadth: HealthBreadth | null }) {
  const up = breadth?.upCount ?? 0;
  const down = breadth?.downCount ?? 0;
  const advTotal = up + down;
  const upW = advTotal > 0 ? Math.max(0, Math.min(100, (up / advTotal) * 100)) : 0;
  const downW = advTotal > 0 ? Math.max(0, 100 - upW) : 0;
  return (
    <div className={styles["block"]}>
      <div className={styles["blockHead"]}>
        <span className={styles["blockTitle"]}>Breadth</span>
        <span className={styles["blockHint"]}>
          {breadth !== null ? `${breadth.totalCount} assets` : "—"}
        </span>
      </div>
      <div className={styles["breadthRow"]}>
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
          <clipPath id="mhp-breadth-clip">
            <rect x={0} y={0} width={100} height={5} rx={2.5} />
          </clipPath>
        </defs>
        <g clipPath="url(#mhp-breadth-clip)">
          <rect x={0} y={0} width={100} height={5} className={styles["svgTrack"]} />
          {upW > 0 ? <rect x={0} y={0} width={upW} height={5} className={styles["svgUp"]} /> : null}
          {downW > 0 ? (
            <rect x={upW} y={0} width={downW} height={5} className={styles["svgDown"]} />
          ) : null}
        </g>
      </svg>
      <p className={styles["breadthMeta"]}>
        Near ATH {breadth !== null ? breadth.nearAthCount : "—"} · Near 24h low{" "}
        {breadth !== null ? breadth.nearLowCount : "—"}
      </p>
    </div>
  );
}

function SectorRailBlock({
  sectors,
  scaleMax,
}: {
  readonly sectors: readonly HealthSectorRow[];
  readonly scaleMax: number;
}) {
  return (
    <div className={cx(styles["block"], styles["sectorsBlock"])}>
      <div className={styles["blockHead"]}>
        <span className={styles["blockTitle"]}>Top sectors</span>
        <span className={styles["blockHint"]}>24h</span>
      </div>
      {sectors.length > 0 ? (
        <ul className={styles["sectorList"]}>
          {sectors.map((s) => {
            const pct = s.change24hPct;
            const tone = pctTone(pct);
            const mag =
              pct !== null && Number.isFinite(pct) && pct !== 0
                ? Math.max(5, Math.min(BAR_HALF, (Math.abs(pct) / scaleMax) * BAR_HALF))
                : 0;
            const rectX = tone === "up" ? BAR_HALF : BAR_HALF - mag;
            return (
              <li key={s.id}>
                <Link
                  href={`/explore?tab=markets&submarket=${encodeURIComponent(s.id)}`}
                  className={styles["sectorRow"]}
                  prefetch={false}
                >
                  <span className={styles["sectorName"]} title={s.name}>
                    {shortSectorLabel(s.id, s.name)}
                  </span>
                  <svg
                    className={styles["divBarSvg"]}
                    viewBox="0 0 100 6"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <line x1={BAR_HALF} y1={0} x2={BAR_HALF} y2={6} className={styles["divAxis"]} />
                    {mag > 0 ? (
                      <rect
                        x={rectX}
                        y={0.5}
                        width={mag}
                        height={5}
                        rx={1.5}
                        className={tone === "up" ? styles["svgUp"] : styles["svgDown"]}
                      />
                    ) : null}
                  </svg>
                  <span className={cx(styles["sectorPct"], toneClass(pct))}>
                    {formatSignedPct(pct)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles["railSkeleton"]} />
      )}
    </div>
  );
}

export interface MarketHealthPreviewProps {
  /** Optional preloaded snapshot for deterministic rendering and tests. */
  readonly initialHealth?: MarketHealthWire | null;
}

/** Minimal homepage Market Health preview surfacing live treemap, breadth, and top sectors. */
export function MarketHealthPreview({ initialHealth }: MarketHealthPreviewProps) {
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

  const sectors = useMemo(() => topPreviewSectors(health?.sectors ?? []), [health]);
  const scaleMax = useMemo(() => sectorBarScaleMax(sectors.map((s) => s.change24hPct)), [sectors]);
  const benchmarks = (health?.benchmarks ?? []).slice(0, 3);

  if (!loading && (health === null || health.source === null)) {
    return (
      <section className={styles["section"]} aria-labelledby="market-health-heading">
        <div className={styles["head"]}>
          <h2 id="market-health-heading" className={styles["heading"]}>
            Market health.
          </h2>
          <Link href="/explore?tab=markets" className={styles["headLink"]} prefetch={false}>
            Open full map →
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className={styles["section"]} aria-labelledby="market-health-heading">
      <div className={styles["head"]}>
        <h2 id="market-health-heading" className={styles["heading"]}>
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
          <Link href="/explore?tab=markets" className={styles["headLink"]} prefetch={false}>
            Open full map →
          </Link>
        </div>
      </div>

      <div className={styles["card"]} aria-busy={loading || undefined}>
        <Link href="/explore?tab=markets" className={styles["mapLink"]} prefetch={false}>
          <div className={styles["mapWrap"]}>
            <MarketHealthPreviewMap groups={health?.mapGroups ?? []} />
          </div>
          <span className={styles["mapCaption"]}>
            Click map to explore all sectors &amp; submarkets →
          </span>
        </Link>

        <div className={styles["rail"]}>
          <BreadthBlock breadth={health?.breadth ?? null} />
          <SectorRailBlock sectors={sectors} scaleMax={scaleMax} />
          <div className={styles["railFoot"]}>
            <Link href="/explore?tab=markets" className={styles["expandLink"]} prefetch={false}>
              Expand full terminal →
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
