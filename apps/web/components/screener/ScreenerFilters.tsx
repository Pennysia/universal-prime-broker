"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";
import {
  DEX_OPTIONS,
  type PoolFilterState,
  SCREENER_PRESETS,
  type ScreenerPresetMeta,
} from "./screener-types";

export interface ScreenerFiltersProps {
  readonly filters: PoolFilterState;
  readonly loading: boolean;
  readonly onSelectPreset: (preset: ScreenerPresetMeta) => void;
  readonly onChange: (next: PoolFilterState) => void;
  readonly onApply: () => void;
}

/** CoinGecko Trading Screener preset bar and custom onchain Solana pool filters. */
export function ScreenerFilters({
  filters,
  loading,
  onSelectPreset,
  onChange,
  onApply,
}: ScreenerFiltersProps) {
  const update = (patch: Partial<PoolFilterState>) =>
    onChange({ ...filters, ...patch, preset: "custom" });

  return (
    <>
      <section className={styles["presetRow"]} aria-label="CoinGecko screener presets">
        {SCREENER_PRESETS.map((preset) => {
          const active = filters.preset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              className={cx(styles["presetBtn"], active && styles["presetBtnActive"])}
              onClick={() => onSelectPreset(preset)}
            >
              <span className={styles["presetLabel"]}>{preset.label}</span>
              <span className={styles["presetHint"]}>{preset.hint}</span>
            </button>
          );
        })}
      </section>

      <section className={styles["filterPanel"]} aria-label="Custom pool screener filters">
        <div className={styles["filterGrid"]}>
          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Solana DEX</span>
            <select
              className={styles["select"]}
              value={filters.dex}
              onChange={(e) => update({ dex: e.target.value })}
            >
              {DEX_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Min Liquidity</span>
            <select
              className={styles["select"]}
              value={filters.liqMin}
              onChange={(e) => update({ liqMin: e.target.value })}
            >
              <option value="">Any reserve</option>
              <option value="10000">$10K+</option>
              <option value="50000">$50K+</option>
              <option value="250000">$250K+</option>
              <option value="1000000">$1M+</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Min 24h Volume</span>
            <select
              className={styles["select"]}
              value={filters.volMin}
              onChange={(e) => update({ volMin: e.target.value })}
            >
              <option value="">Any volume</option>
              <option value="25000">$25K+</option>
              <option value="100000">$100K+</option>
              <option value="500000">$500K+</option>
              <option value="2000000">$2M+</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>FDV Band</span>
            <select
              className={styles["select"]}
              value={filters.fdvBand}
              onChange={(e) => update({ fdvBand: e.target.value })}
            >
              <option value="">Any FDV</option>
              <option value="100000-10000000">$100K – $10M</option>
              <option value="100000-25000000">$100K – $25M</option>
              <option value="10000000-250000000">$10M – $250M</option>
              <option value="250000000-">$250M+</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Max Pool Age</span>
            <select
              className={styles["select"]}
              value={filters.ageMaxHours}
              onChange={(e) => update({ ageMaxHours: e.target.value })}
            >
              <option value="">Any age</option>
              <option value="6">≤ 6 hours</option>
              <option value="24">≤ 24 hours</option>
              <option value="72">≤ 3 days</option>
              <option value="168">≤ 7 days</option>
            </select>
          </label>

          <label className={styles["field"]}>
            <span className={styles["fieldLabel"]}>Sort Pools By</span>
            <select
              className={styles["select"]}
              value={filters.sort}
              onChange={(e) => update({ sort: e.target.value })}
            >
              <option value="h24_volume_usd_desc">24h Volume</option>
              <option value="reserve_in_usd_desc">Liquidity Reserve</option>
              <option value="h24_tx_count_desc">24h Transactions</option>
              <option value="h24_price_change_percentage_desc">24h Price Change</option>
              <option value="h1_price_change_percentage_desc">1h Price Change</option>
              <option value="pool_created_at_desc">Newest Pools</option>
            </select>
          </label>
        </div>

        <div className={styles["filterFoot"]}>
          <div className={styles["checksRow"]}>
            <label className={styles["checkLabel"]}>
              <input
                type="checkbox"
                checked={filters.goodGtScore}
                onChange={(e) => update({ goodGtScore: e.target.checked })}
              />
              <span>GT Score ≥ 75 (CoinGecko quality filter)</span>
            </label>
            <label className={styles["checkLabel"]}>
              <input
                type="checkbox"
                checked={filters.onCoingecko}
                onChange={(e) => update({ onCoingecko: e.target.checked })}
              />
              <span>Listed on CoinGecko</span>
            </label>
          </div>
          <div className={styles["applyRow"]}>
            <button
              type="button"
              className={styles["primaryBtn"]}
              disabled={loading}
              onClick={onApply}
            >
              {loading ? "Screening…" : "Apply filters"}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
