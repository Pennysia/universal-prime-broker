"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import type { HealthMapPeriod } from "../markets/health-types";
import type { TreemapTone } from "../markets/treemap-layout";
import styles from "./HeroHealthCard.module.css";

const HERO_PERIODS: readonly (readonly [HealthMapPeriod, string])[] = [
  ["24h", "24h"],
  ["1h", "1h"],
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

export interface HeroHealthHeaderProps {
  readonly segmentTabs: readonly { readonly id: string; readonly label: string }[];
  readonly activeSegment: string;
  readonly period: HealthMapPeriod;
  readonly onSelectSegment: (id: string) => void;
  readonly onSelectPeriod: (period: HealthMapPeriod) => void;
}

/** Header row, heat intensity legend, 24h/1h toggle, and category tabs for HeroHealthCard. */
export function HeroHealthHeader({
  segmentTabs,
  activeSegment,
  period,
  onSelectSegment,
  onSelectPeriod,
}: HeroHealthHeaderProps) {
  return (
    <>
      <div className={styles["headRow"]}>
        <Link href="/explore?tab=markets" className={styles["head"]} prefetch={false}>
          <svg
            className={styles["headIcon"]}
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 12h4l3-7 4 14 3-7h4" />
          </svg>
          <span className={styles["title"]}>Market health</span>
          <span className={styles["chev"]} aria-hidden="true">
            ›
          </span>
        </Link>

        <div className={styles["headTools"]}>
          <fieldset className={styles["periodGroup"]} aria-label="Heatmap change period">
            {HERO_PERIODS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={period === id}
                className={cx(styles["periodBtn"], period === id && styles["periodBtnActive"])}
                onClick={() => onSelectPeriod(id)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </div>
      </div>

      <div className={styles["segRow"]}>
        {segmentTabs.length > 1 ? (
          <div className={styles["segTabs"]} role="tablist" aria-label="Market heatmap segments">
            {segmentTabs.map((item) => {
              const active = activeSegment === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={cx(styles["segTab"], active && styles["segTabActive"])}
                  onClick={() => onSelectSegment(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        ) : null}

        <span className={styles["legend"]} aria-hidden="true">
          <span className={styles["legendLabel"]}>−7%</span>
          <span className={styles["legendSwatches"]}>
            {LEGEND_TONES.map((t) => (
              <span key={t} className={cx(styles["legendSwatch"], SWATCH_CLASS[t])} />
            ))}
          </span>
          <span className={styles["legendLabel"]}>+7%</span>
        </span>
      </div>
    </>
  );
}
