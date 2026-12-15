"use client";

import { cx } from "../../lib/ui/cx";
import {
  type HealthMapGroup,
  type HealthMapMetric,
  type HealthMapPeriod,
  type HealthSectorRow,
  shortSectorLabel,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";
import type { TreemapTone } from "./treemap-layout";

const PERIODS: readonly (readonly [HealthMapPeriod, string])[] = [
  ["1h", "1H"],
  ["24h", "24H"],
  ["7d", "7D"],
];
const METRICS: readonly (readonly [HealthMapMetric, string])[] = [
  ["marketCap", "Market cap"],
  ["volume", "Volume"],
];
const LEGEND_TONES: readonly TreemapTone[] = [
  "down4",
  "down3",
  "down2",
  "down1",
  "flat",
  "up1",
  "up2",
  "up3",
  "up4",
];

const SWATCH_CLASS: Readonly<Record<TreemapTone, string | undefined>> = {
  up4: styles["swatchUp4"],
  up3: styles["swatchUp3"],
  up2: styles["swatchUp2"],
  up1: styles["swatchUp1"],
  flat: styles["swatchFlat"],
  down1: styles["swatchDown1"],
  down2: styles["swatchDown2"],
  down3: styles["swatchDown3"],
  down4: styles["swatchDown4"],
};

export interface MarketHealthTreemapHeaderProps {
  readonly groups: readonly HealthMapGroup[];
  readonly sectors?: readonly HealthSectorRow[];
  readonly metric: HealthMapMetric;
  readonly period: HealthMapPeriod;
  readonly activeSubmarket: string | null;
  readonly onMetricChange: (metric: HealthMapMetric) => void;
  readonly onPeriodChange: (period: HealthMapPeriod) => void;
  readonly onSelectSubmarket: (submarketId: string) => void;
  readonly onClearSubmarket: () => void;
}

/** Header controls, intensity legend, and category segment tabs for the `/markets` heatmap. */
export function MarketHealthTreemapHeader(props: MarketHealthTreemapHeaderProps) {
  const { groups, sectors, metric, period, activeSubmarket } = props;
  const tabSource =
    sectors !== undefined && sectors.length > 0
      ? sectors.slice(0, 10).map((s) => ({ id: s.id, label: shortSectorLabel(s.id, s.name) }))
      : groups.map((g) => ({ id: g.id, label: shortSectorLabel(g.id, g.name) }));

  return (
    <>
      <div className={styles["cardHead"]}>
        <div className={styles["mapHeaderLeft"]}>
          <h2 id="mh-map-h" className={styles["cardTitle"]}>
            Market map
          </h2>
          <span className={styles["heatLegend"]} aria-hidden="true">
            <span className={styles["heatLegendLabel"]}>−7%</span>
            <span className={styles["heatLegendSwatches"]}>
              {LEGEND_TONES.map((t) => (
                <span key={t} className={cx(styles["heatSwatch"], SWATCH_CLASS[t])} />
              ))}
            </span>
            <span className={styles["heatLegendLabel"]}>+7%</span>
          </span>
        </div>

        <div className={styles["mapControls"]}>
          <fieldset className={styles["inlineTextGroup"]} aria-label="Treemap tile sizing metric">
            {METRICS.map(([id, text]) => (
              <button
                key={id}
                type="button"
                aria-pressed={metric === id}
                className={cx(
                  styles["inlineLinkBtn"],
                  metric === id && styles["inlineLinkBtnActive"],
                )}
                onClick={() => props.onMetricChange(id)}
              >
                {text}
              </button>
            ))}
          </fieldset>
          <span className={styles["controlDivider"]} aria-hidden="true">
            ·
          </span>
          <fieldset className={styles["inlineTextGroup"]} aria-label="Treemap color change period">
            {PERIODS.map(([id, text]) => (
              <button
                key={id}
                type="button"
                aria-pressed={period === id}
                className={cx(
                  styles["inlineLinkBtn"],
                  period === id && styles["inlineLinkBtnActive"],
                )}
                onClick={() => props.onPeriodChange(id)}
              >
                {text}
              </button>
            ))}
          </fieldset>
        </div>
      </div>

      {tabSource.length > 0 ? (
        <div className={styles["mapSegTabs"]} role="tablist" aria-label="Market map categories">
          <button
            type="button"
            role="tab"
            aria-selected={activeSubmarket === null}
            className={cx(
              styles["mapSegTab"],
              activeSubmarket === null && styles["mapSegTabActive"],
            )}
            onClick={props.onClearSubmarket}
          >
            All
          </button>
          {tabSource.map((seg) => {
            const active = activeSubmarket === seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={cx(styles["mapSegTab"], active && styles["mapSegTabActive"])}
                onClick={() =>
                  active ? props.onClearSubmarket() : props.onSelectSubmarket(seg.id)
                }
              >
                {seg.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
