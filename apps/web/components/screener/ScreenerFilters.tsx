"use client";

import { type ReactNode, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Screener.module.css";
import { DEX_OPTIONS, SCREENER_PRESETS, type ScreenerPresetMeta } from "./screener-presets";
import type { PoolFilterState } from "./screener-types";

export interface ScreenerFiltersProps {
  readonly filters: PoolFilterState;
  readonly loading: boolean;
  readonly themesSlot?: ReactNode;
  readonly viewSlot?: ReactNode;
  readonly onSelectPreset: (preset: ScreenerPresetMeta) => void;
  readonly onChange: (next: PoolFilterState) => void;
  readonly onApply: () => void;
}

function countActiveFilters(f: PoolFilterState): number {
  let n = 0;
  if (f.dex) n += 1;
  if (f.quote) n += 1;
  if (f.liqMin) n += 1;
  if (f.volMin) n += 1;
  if (f.buys24hMin) n += 1;
  if (f.fdvBand) n += 1;
  if (f.ageMaxHours) n += 1;
  if (f.goodGtScore) n += 1;
  if (f.onCoingecko) n += 1;
  if (f.hasSocial) n += 1;
  return n;
}

/** Compact single-row dropdown toolbar (Preset + Themes + view toggles + collapsible filters). */
export function ScreenerFilters({
  filters,
  loading,
  themesSlot,
  viewSlot,
  onSelectPreset,
  onChange,
  onApply,
}: ScreenerFiltersProps) {
  const [open, setOpen] = useState(false);
  const activeCount = countActiveFilters(filters);
  const update = (patch: Partial<PoolFilterState>) =>
    onChange({ ...filters, ...patch, preset: "custom" });
  const activePreset = SCREENER_PRESETS.find((p) => p.id === filters.preset) ?? null;

  return (
    <div className={styles["toolbarWrap"]}>
      <div className={styles["toolbarRow"]}>
        <div className={styles["toolbarControls"]}>
          <label
            className={styles["dropdownControl"]}
            title={activePreset?.hint ?? "Custom pool filter"}
          >
            <span className={styles["dropdownLabel"]}>Preset</span>
            <select
              className={styles["dropdownSelect"]}
              aria-label="Screener preset"
              value={filters.preset}
              disabled={loading}
              onChange={(e) => {
                const picked = SCREENER_PRESETS.find((p) => p.id === e.target.value);
                if (picked !== undefined) onSelectPreset(picked);
              }}
            >
              {SCREENER_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              {filters.preset === "custom" ? <option value="custom">Custom</option> : null}
            </select>
          </label>

          {themesSlot}

          <button
            type="button"
            className={cx(styles["filterToggle"], open && styles["filterToggleActive"])}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 6h18M7 12h10M10 18h4" />
            </svg>
            <span>Filters</span>
            {activeCount > 0 ? <span className={styles["filterCount"]}>{activeCount}</span> : null}
          </button>
        </div>

        {viewSlot}
      </div>

      {open ? (
        <section className={styles["filterPanel"]} aria-label="Custom pool filters">
          <div className={styles["filterGrid"]}>
            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>DEX</span>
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
              <span className={styles["fieldLabel"]}>Quote</span>
              <select
                className={styles["select"]}
                value={filters.quote}
                onChange={(e) => update({ quote: e.target.value })}
              >
                <option value="">Any quote</option>
                <option value="sol">SOL pairs</option>
                <option value="usdc">USDC pairs</option>
                <option value="usdt">USDT pairs</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>Min Liquidity</span>
              <select
                className={styles["select"]}
                value={filters.liqMin}
                onChange={(e) => update({ liqMin: e.target.value })}
              >
                <option value="">Any</option>
                <option value="10000">$10K+</option>
                <option value="25000">$25K+</option>
                <option value="50000">$50K+</option>
                <option value="100000">$100K+</option>
                <option value="250000">$250K+</option>
                <option value="1000000">$1M+</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>Min 24h Vol</span>
              <select
                className={styles["select"]}
                value={filters.volMin}
                onChange={(e) => update({ volMin: e.target.value })}
              >
                <option value="">Any</option>
                <option value="25000">$25K+</option>
                <option value="100000">$100K+</option>
                <option value="500000">$500K+</option>
                <option value="2000000">$2M+</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>Min 24h Buys</span>
              <select
                className={styles["select"]}
                value={filters.buys24hMin}
                onChange={(e) => update({ buys24hMin: e.target.value })}
              >
                <option value="">Any</option>
                <option value="50">50+</option>
                <option value="100">100+</option>
                <option value="200">200+</option>
                <option value="500">500+</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>FDV</span>
              <select
                className={styles["select"]}
                value={filters.fdvBand}
                onChange={(e) => update({ fdvBand: e.target.value })}
              >
                <option value="">Any</option>
                <option value="-25000000">≤ $25M</option>
                <option value="100000-10000000">$100K – $10M</option>
                <option value="100000-25000000">$100K – $25M</option>
                <option value="10000000-250000000">$10M – $250M</option>
                <option value="250000000-">$250M+</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>Max Age</span>
              <select
                className={styles["select"]}
                value={filters.ageMaxHours}
                onChange={(e) => update({ ageMaxHours: e.target.value })}
              >
                <option value="">Any</option>
                <option value="6">≤ 6h</option>
                <option value="24">≤ 24h</option>
                <option value="72">≤ 3d</option>
                <option value="168">≤ 7d</option>
              </select>
            </label>

            <label className={styles["field"]}>
              <span className={styles["fieldLabel"]}>Sort</span>
              <select
                className={styles["select"]}
                value={filters.sort}
                onChange={(e) => update({ sort: e.target.value })}
              >
                <option value="h24_volume_usd_desc">24h Volume</option>
                <option value="m5_trending">Trending (5m)</option>
                <option value="h1_trending">Trending (1h)</option>
                <option value="h6_trending">Trending (6h)</option>
                <option value="h24_trending">Trending (24h)</option>
                <option value="reserve_in_usd_desc">Liquidity</option>
                <option value="h24_tx_count_desc">24h Txs</option>
                <option value="h24_price_change_percentage_desc">24h Change</option>
                <option value="h1_price_change_percentage_desc">1h Change</option>
                <option value="pool_created_at_desc">Newest</option>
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
                <span>GT Score ≥ 75</span>
              </label>
              <label className={styles["checkLabel"]}>
                <input
                  type="checkbox"
                  checked={filters.onCoingecko}
                  onChange={(e) => update({ onCoingecko: e.target.checked })}
                />
                <span>CoinGecko listed</span>
              </label>
              <label className={styles["checkLabel"]}>
                <input
                  type="checkbox"
                  checked={filters.hasSocial}
                  onChange={(e) => update({ hasSocial: e.target.checked })}
                />
                <span>Has socials</span>
              </label>
            </div>
            <button
              type="button"
              className={styles["primaryBtn"]}
              disabled={loading}
              onClick={onApply}
            >
              {loading ? "Loading…" : "Apply"}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
