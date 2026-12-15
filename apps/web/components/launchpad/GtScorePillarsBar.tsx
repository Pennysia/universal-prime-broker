"use client";

/**
 * Pure SVG 5-pillar GeckoTerminal GT Score bar breakdown (`Pool`, `Transactions`, `Creation`,
 * `Info`, `Holders`). Uses SVG attributes + CSS Modules only (zero inline styles).
 * Missing pillars render as `—` (never synthesized as `0`).
 */
import type { GtScoreDetails } from "../../lib/market/token-intel";
import { cx } from "../../lib/ui/cx";
import styles from "./LaunchpadResearchDrawer.module.css";
import { buildGtScorePillars, type GtPillarRow, gtPillarTone } from "./launchpad-model";

const TONE_CLASS: Readonly<Record<GtPillarRow["tone"], string>> = {
  strong: "pillarStrong",
  moderate: "pillarModerate",
  weak: "pillarWeak",
  missing: "pillarMissing",
};

export interface GtScorePillarsBarProps {
  readonly gtScore: number | null;
  readonly details: GtScoreDetails | null | undefined;
  readonly loading?: boolean;
}

export function GtScorePillarsBar({ gtScore, details, loading = false }: GtScorePillarsBarProps) {
  const pillars = buildGtScorePillars(details);
  const overallTone = gtPillarTone(gtScore);
  const overallLabel =
    gtScore !== null && Number.isFinite(gtScore) ? `${Math.round(gtScore)}/100` : "—";

  return (
    <div className={styles["gtCard"]} aria-busy={loading}>
      <div className={styles["gtHead"]}>
        <span className={styles["gtTitle"]}>5-Pillar GT Score</span>
        <span className={cx(styles["gtOverall"], styles[TONE_CLASS[overallTone]])}>
          {loading && gtScore === null ? "Loading…" : overallLabel}
        </span>
      </div>

      <ul className={styles["pillarList"]} aria-label="GT Score 5-pillar breakdown">
        {pillars.map((pillar) => {
          const fillW = pillar.score === null ? 0 : Math.max(2, Math.round(pillar.score));
          return (
            <li key={pillar.key} className={styles["pillarRow"]}>
              <span className={styles["pillarLabel"]}>{pillar.label}</span>
              <svg
                className={styles["pillarSvg"]}
                viewBox="0 0 100 8"
                width="100"
                height="8"
                role="img"
                aria-label={
                  pillar.score === null
                    ? `${pillar.label}: unavailable`
                    : `${pillar.label}: ${Math.round(pillar.score)} out of 100`
                }
              >
                <rect className={styles["pillarTrack"]} x="0" y="0" width="100" height="8" rx="4" />
                {pillar.score !== null ? (
                  <rect
                    className={cx(styles["pillarFill"], styles[TONE_CLASS[pillar.tone]])}
                    x="0"
                    y="0"
                    width={fillW}
                    height="8"
                    rx="4"
                  />
                ) : null}
              </svg>
              <span className={styles["pillarValue"]}>
                {pillar.score === null ? "—" : Math.round(pillar.score)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
