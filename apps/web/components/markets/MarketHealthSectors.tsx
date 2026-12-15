"use client";

import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthBreadth,
  type HealthSectorRow,
  pctTone,
  sectorBarScaleMax,
  shortSectorLabel,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";

const BAR_VIEW_W = 100;
const BAR_VIEW_H = 8;
const BAR_HALF = 50;

export interface MarketHealthSectorsProps {
  readonly sectors: readonly HealthSectorRow[];
  readonly breadth: HealthBreadth | null;
  readonly activeSubmarket: string | null;
  readonly loading: boolean;
  readonly onToggleSubmarket: (sector: HealthSectorRow) => void;
}

/** Left column of the Market Health Terminal: diverging-bar Sectors card + continuous Breadth card. */
export function MarketHealthSectors({
  sectors,
  breadth,
  activeSubmarket,
  loading,
  onToggleSubmarket,
}: MarketHealthSectorsProps) {
  const visible = sectors.slice(0, 12);
  const scaleMax = sectorBarScaleMax(visible.map((row) => row.change24hPct));

  const up = breadth?.upCount ?? 0;
  const down = breadth?.downCount ?? 0;
  const advTotal = up + down;
  const upWidth = advTotal > 0 ? Math.max(0, Math.min(100, (up / advTotal) * 100)) : 0;
  const downWidth = advTotal > 0 ? Math.max(0, 100 - upWidth) : 0;

  return (
    <div className={styles["leftCol"]}>
      <section className={cx(styles["card"], styles["sectorsCard"])} aria-labelledby="mh-sectors-h">
        <div className={styles["cardHead"]}>
          <h2 id="mh-sectors-h" className={styles["cardTitle"]}>
            Sectors
          </h2>
          {activeSubmarket !== null ? <span className={styles["cardHint"]}>Filtered</span> : null}
        </div>

        {visible.length === 0 ? (
          <p className={styles["emptyInline"]}>
            {loading ? "Loading sector performance…" : "No live sector data right now."}
          </p>
        ) : (
          <ul className={styles["sectorList"]}>
            {visible.map((sector) => {
              const active = activeSubmarket === sector.id;
              const pct = sector.change24hPct;
              const tone = pctTone(pct);
              const label = shortSectorLabel(sector.id, sector.name);
              const mag =
                pct !== null && Number.isFinite(pct) && pct !== 0
                  ? Math.max(4, Math.min(BAR_HALF, (Math.abs(pct) / scaleMax) * BAR_HALF))
                  : 0;
              const rectX = tone === "up" ? BAR_HALF : BAR_HALF - mag;

              return (
                <li key={sector.id}>
                  <button
                    type="button"
                    aria-pressed={active}
                    className={cx(styles["sectorRow"], active && styles["sectorRowActive"])}
                    onClick={() => onToggleSubmarket(sector)}
                  >
                    <span className={styles["sectorName"]} title={sector.name}>
                      {label}
                    </span>

                    <svg
                      className={styles["divBarSvg"]}
                      viewBox={`0 0 ${BAR_VIEW_W} ${BAR_VIEW_H}`}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <line
                        x1={BAR_HALF}
                        y1={0}
                        x2={BAR_HALF}
                        y2={BAR_VIEW_H}
                        className={styles["divBarAxis"]}
                      />
                      {mag > 0 ? (
                        <rect
                          x={rectX}
                          y={0.5}
                          width={mag}
                          height={BAR_VIEW_H - 1}
                          rx={2}
                          className={tone === "up" ? styles["svgBarUp"] : styles["svgBarDown"]}
                        />
                      ) : null}
                    </svg>

                    <span
                      className={cx(
                        styles["sectorPct"],
                        tone === "up"
                          ? styles["toneUp"]
                          : tone === "down"
                            ? styles["toneDown"]
                            : styles["toneFlat"],
                      )}
                    >
                      {formatSignedPct(pct)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={cx(styles["card"], styles["cardClear"])} aria-labelledby="mh-breadth-h">
        <div className={styles["cardHead"]}>
          <h2 id="mh-breadth-h" className={styles["cardTitle"]}>
            Breadth
          </h2>
          {breadth !== null ? (
            <span className={styles["cardHint"]}>{breadth.totalCount} assets</span>
          ) : null}
        </div>

        <div className={styles["breadthCounts"]}>
          <div className={styles["breadthPair"]}>
            <span className={cx(styles["breadthBig"], styles["toneUp"])}>
              {breadth !== null ? up.toLocaleString("en-US") : "—"}
            </span>
            <span className={styles["breadthWord"]}>up</span>
          </div>
          <div className={styles["breadthPair"]}>
            <span className={cx(styles["breadthBig"], styles["toneDown"])}>
              {breadth !== null ? down.toLocaleString("en-US") : "—"}
            </span>
            <span className={styles["breadthWord"]}>down</span>
          </div>
        </div>

        <svg
          className={styles["breadthBarSvg"]}
          viewBox="0 0 100 6"
          preserveAspectRatio="none"
          role="img"
          aria-label={
            breadth !== null ? `${up} advancing versus ${down} declining` : "Breadth loading"
          }
        >
          <defs>
            <clipPath id="mh-breadth-clip">
              <rect x={0} y={0} width={100} height={6} rx={3} />
            </clipPath>
          </defs>
          <g clipPath="url(#mh-breadth-clip)">
            <rect x={0} y={0} width={100} height={6} className={styles["svgTrack"]} />
            {upWidth > 0 ? (
              <rect x={0} y={0} width={upWidth} height={6} className={styles["svgBarUp"]} />
            ) : null}
            {downWidth > 0 ? (
              <rect
                x={upWidth}
                y={0}
                width={downWidth}
                height={6}
                className={styles["svgBarDown"]}
              />
            ) : null}
          </g>
        </svg>

        <dl className={styles["breadthFoot"]}>
          <div className={styles["breadthStat"]}>
            <dt>Near ATH</dt>
            <dd>{breadth !== null ? breadth.nearAthCount : "—"}</dd>
          </div>
          <div className={styles["breadthStat"]}>
            <dt>Near 24h low</dt>
            <dd>{breadth !== null ? breadth.nearLowCount : "—"}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
