"use client";

import Link from "next/link";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  HEALTH_SCOPES,
  type HealthBenchmark,
  type HealthIndustryGroup,
  type MarketHealthScope,
  pctTone,
  shortSectorLabel,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";

export interface MarketHealthTopBarProps {
  readonly scope: MarketHealthScope;
  readonly industry: string | null;
  readonly submarket: string | null;
  readonly submarketName: string | null;
  readonly industries: readonly HealthIndustryGroup[];
  readonly benchmarks: readonly HealthBenchmark[];
  readonly loading: boolean;
  readonly onSelectScope: (scope: MarketHealthScope) => void;
  readonly onSelectIndustry: (industryId: string | null) => void;
  readonly onClearSubmarket: () => void;
}

/** Top utility bar: live status pulse, scope switcher, drill-down breadcrumbs, and live benchmarks. */
export function MarketHealthTopBar({
  scope,
  industry,
  submarket,
  submarketName,
  industries,
  benchmarks,
  loading,
  onSelectScope,
  onSelectIndustry,
  onClearSubmarket,
}: MarketHealthTopBarProps) {
  const activeIndustryObj =
    industry !== null ? (industries.find((item) => item.id === industry) ?? null) : null;
  const subLabel =
    submarket !== null ? shortSectorLabel(submarket, submarketName ?? submarket) : null;
  const showIndustryChip =
    activeIndustryObj !== null &&
    (submarket === null ||
      (activeIndustryObj.id !== submarket &&
        activeIndustryObj.name.trim().toLowerCase() !== (subLabel ?? "").trim().toLowerCase() &&
        activeIndustryObj.name.trim().toLowerCase() !==
          (submarketName ?? "").trim().toLowerCase()));

  return (
    <div className={styles["topBar"]}>
      <div className={styles["topLeft"]}>
        <span className={styles["liveBadge"]}>
          <span className={styles["liveDot"]} aria-hidden="true" />
          <span className={styles["liveStrong"]}>24/7 Live</span>
          <span className={styles["liveSep"]} aria-hidden="true">
            ·
          </span>
          <span>CoinGecko</span>
        </span>

        <fieldset className={styles["scopeGroup"]} aria-label="Market scope">
          {HEALTH_SCOPES.map((item) => {
            const active = scope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                className={cx(styles["scopeBtn"], active && styles["scopeBtnActive"])}
                onClick={() => onSelectScope(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </fieldset>

        {showIndustryChip || submarket !== null ? (
          <nav className={styles["crumbRow"]} aria-label="Active drill-down filter">
            {showIndustryChip && activeIndustryObj !== null ? (
              <button
                type="button"
                className={styles["crumbChip"]}
                onClick={() => onSelectIndustry(null)}
                title="Clear industry filter"
              >
                <span>{activeIndustryObj.name}</span>
                <span aria-hidden="true">×</span>
              </button>
            ) : null}
            {submarket !== null ? (
              <button
                type="button"
                className={styles["crumbChip"]}
                onClick={onClearSubmarket}
                title="Clear submarket filter"
              >
                <span>{subLabel}</span>
                <span aria-hidden="true">×</span>
              </button>
            ) : null}
          </nav>
        ) : null}

        {loading ? (
          <span className={styles["syncHint"]} role="status">
            Syncing…
          </span>
        ) : null}
      </div>

      {benchmarks.length > 0 ? (
        <ul className={styles["benchmarks"]} aria-label="Market benchmarks">
          {benchmarks.map((item) => {
            const tone = pctTone(item.change24hPct);
            const pctClass =
              tone === "up"
                ? styles["toneUp"]
                : tone === "down"
                  ? styles["toneDown"]
                  : styles["toneFlat"];
            const inner = (
              <>
                <span className={styles["benchSym"]}>{item.symbol}</span>
                <span className={cx(styles["benchPct"], pctClass)}>
                  {formatSignedPct(item.change24hPct)}
                </span>
              </>
            );
            return (
              <li key={item.id} className={styles["benchItem"]}>
                {item.tradeHref !== null ? (
                  <Link href={item.tradeHref} className={styles["benchLink"]}>
                    {inner}
                  </Link>
                ) : (
                  <span className={styles["benchStatic"]}>{inner}</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
