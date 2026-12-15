"use client";

/**
 * Legend-style overlay checkboxes underneath the chart plot:
 * `Price` + `Market cap`, `Holders`, `Circulation`, `Volume`, `Liquidity`, `Traders`,
 * plus quiet data-source attribution on the right.
 */

import { cx } from "../../../lib/ui/cx";
import { poolUrl, shortAddress } from "../../../lib/ui/links";
import { ExternalLink } from "../../ui/ExternalLink";
import type { ToggleId } from "./chart-overlays";
import styles from "./Depth.module.css";

export interface OverlayToggleItem {
  readonly id: ToggleId;
  readonly label: string;
  readonly about: string;
  readonly checked: boolean;
  /** True when the overlay has no data (e.g., Smart-Money entry requires >= 3 traders). */
  readonly disabled?: boolean;
  /** Non-null when checked but no series history is available for the active range. */
  readonly note: string | null;
  /** Optional swatch override (e.g. `"up"` / `"down"` / `"price"` for the Price checkbox). */
  readonly swatch?: string;
}

export interface ChartOverlayTogglesProps {
  readonly toggles: readonly OverlayToggleItem[];
  readonly onChange: (id: ToggleId, checked: boolean) => void;
  readonly sourceLabel: string;
  readonly volumeSource: "geckoterminal" | "coingecko" | null;
  readonly poolAddress: string | null;
}

const SWATCH_CLASS: Readonly<Record<string, string>> = {
  price: "swatchPrice",
  up: "swatchUp",
  down: "swatchDown",
  marketCap: "swatchMarketCap",
  holders: "swatchHolders",
  supply: "swatchSupply",
  volume: "swatchVolume",
  liquidity: "swatchLiquidity",
  traders: "swatchTraders",
  smartMoney: "swatchSmartMoney",
};

export function ChartOverlayToggles({
  toggles,
  onChange,
  sourceLabel,
  volumeSource,
  poolAddress,
}: ChartOverlayTogglesProps) {
  const poolHref = poolAddress ? poolUrl(poolAddress) : null;
  const volumeCreditHref =
    volumeSource === "geckoterminal"
      ? (poolHref ?? "https://www.geckoterminal.com")
      : volumeSource === "coingecko"
        ? "https://www.coingecko.com"
        : null;
  const volumeCreditLabel =
    volumeSource === "geckoterminal"
      ? "GeckoTerminal"
      : volumeSource === "coingecko"
        ? "CoinGecko"
        : null;

  return (
    <div className={styles["overlaysFooter"]}>
      <fieldset className={styles["overlaysBar"]}>
        <legend className={styles["srOnly"]}>Series on the chart</legend>
        {toggles.map((item) => {
          const disabled = item.disabled === true;
          const idle = !disabled && item.checked && item.note !== null;
          const swatchKey = SWATCH_CLASS[item.swatch ?? item.id] ?? "swatchPrice";
          return (
            <label
              key={item.id}
              className={cx(
                styles["overlayCheck"],
                item.checked && !disabled && styles["overlayCheckOn"],
                idle && styles["overlayCheckIdle"],
                disabled && styles["overlayCheckDisabled"],
              )}
              title={idle ? `${item.about} ${item.note}.` : item.about}
            >
              <input
                type="checkbox"
                checked={disabled ? false : item.checked}
                disabled={disabled}
                onChange={(e) => onChange(item.id, e.target.checked)}
              />
              <span className={cx(styles["swatch"], styles[swatchKey])} aria-hidden="true" />
              <span>{item.label}</span>
              {idle ? <span className={styles["srOnly"]}>: {item.note}</span> : null}
            </label>
          );
        })}
      </fieldset>

      <span className={styles["sourceCredit"]}>
        <span>Source: {sourceLabel}</span>
        {volumeCreditLabel !== null && volumeCreditHref !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <ExternalLink href={volumeCreditHref}>Vol: {volumeCreditLabel}</ExternalLink>
          </>
        ) : null}
        {poolAddress !== null && poolHref !== null ? (
          <>
            <span aria-hidden="true">·</span>
            <ExternalLink href={poolHref} title={poolAddress}>
              {shortAddress(poolAddress)}
            </ExternalLink>
          </>
        ) : null}
      </span>
    </div>
  );
}
