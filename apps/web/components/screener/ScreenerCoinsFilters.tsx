"use client";

import styles from "./Screener.module.css";
import {
  COINS_CATEGORY_OPTIONS,
  COINS_ORDER_OPTIONS,
  type CoinsFilterState,
  DEFAULT_COINS_FILTERS,
} from "./screener-coins-types";

export interface ScreenerCoinsFiltersProps {
  readonly filters: CoinsFilterState;
  readonly loading: boolean;
  readonly onChange: (next: CoinsFilterState) => void;
  readonly onApply: (next: CoinsFilterState) => void;
}

/** Multi-criteria filter panel for the CoinGecko Coins Megafilter tab. */
export function ScreenerCoinsFilters({
  filters,
  loading,
  onChange,
  onApply,
}: ScreenerCoinsFiltersProps) {
  const patch = (next: Partial<CoinsFilterState>) => onChange({ ...filters, ...next, page: 1 });

  return (
    <section className={styles["filterPanel"]} aria-label="Coins screener filters">
      <div className={styles["filterGrid"]}>
        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Category</span>
          <select
            className={styles["select"]}
            value={filters.category}
            onChange={(e) => patch({ category: e.target.value })}
          >
            {COINS_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value || "all"} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Min MCap</span>
          <select
            className={styles["select"]}
            value={filters.mcapMin}
            onChange={(e) => patch({ mcapMin: e.target.value })}
          >
            <option value="">Any</option>
            <option value="10000000">$10M+</option>
            <option value="100000000">$100M+</option>
            <option value="1000000000">$1B+</option>
            <option value="10000000000">$10B+</option>
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Max MCap</span>
          <select
            className={styles["select"]}
            value={filters.mcapMax}
            onChange={(e) => patch({ mcapMax: e.target.value })}
          >
            <option value="">Any</option>
            <option value="100000000">≤ $100M</option>
            <option value="1000000000">≤ $1B</option>
            <option value="10000000000">≤ $10B</option>
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Min FDV</span>
          <select
            className={styles["select"]}
            value={filters.fdvMin}
            onChange={(e) => patch({ fdvMin: e.target.value })}
          >
            <option value="">Any</option>
            <option value="10000000">$10M+</option>
            <option value="100000000">$100M+</option>
            <option value="1000000000">$1B+</option>
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Min 24h Vol</span>
          <select
            className={styles["select"]}
            value={filters.volMin}
            onChange={(e) => patch({ volMin: e.target.value })}
          >
            <option value="">Any</option>
            <option value="1000000">$1M+</option>
            <option value="10000000">$10M+</option>
            <option value="50000000">$50M+</option>
            <option value="250000000">$250M+</option>
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Min 24h %</span>
          <select
            className={styles["select"]}
            value={filters.change24hMin}
            onChange={(e) => patch({ change24hMin: e.target.value })}
          >
            <option value="">Any</option>
            <option value="0">&gt; 0%</option>
            <option value="5">+5%+</option>
            <option value="15">+15%+</option>
            <option value="-5">-5% or better</option>
          </select>
        </label>

        <label className={styles["field"]}>
          <span className={styles["fieldLabel"]}>Sort By</span>
          <select
            className={styles["select"]}
            value={filters.order}
            onChange={(e) => patch({ order: e.target.value })}
          >
            {COINS_ORDER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={styles["filterFoot"]}>
        <span className={styles["subMeta"]}>Powered by CoinGecko Coins Megafilter (Analyst+)</span>
        <div className={styles["applyRow"]}>
          <button
            type="button"
            className={styles["ghostBtn"]}
            disabled={loading}
            onClick={() => onApply(DEFAULT_COINS_FILTERS)}
          >
            Reset
          </button>
          <button
            type="button"
            className={styles["primaryBtn"]}
            disabled={loading}
            onClick={() => onApply({ ...filters, page: 1 })}
          >
            {loading ? "Screening…" : "Apply"}
          </button>
        </div>
      </div>
    </section>
  );
}
