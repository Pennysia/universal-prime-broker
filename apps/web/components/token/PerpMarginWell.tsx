"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";
import { formatDecimalUsd } from "./provider-groups";

const MARGIN_PRESETS = ["25", "100", "500", "1000"] as const;

export interface PerpMarginWellProps {
  readonly collateralUsd: string;
  readonly sizeUsd: string | null;
  readonly leverage: number;
  readonly busy: boolean;
  readonly onCollateralChange: (next: string) => void;
}

/** USDC margin input well with quick dollar presets for Perps orders. */
export function PerpMarginWell({
  collateralUsd,
  sizeUsd,
  leverage,
  busy,
  onCollateralChange,
}: PerpMarginWellProps) {
  return (
    <div className={styles["amount"]}>
      <div className={styles["amountTop"]}>
        <span>Margin (USDC)</span>
        <span>
          {sizeUsd !== null ? `Size ${formatDecimalUsd(sizeUsd)}` : `${leverage}x notional`}
        </span>
      </div>
      <div className={styles["amountMain"]}>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label="USDC margin collateral"
          className={styles["perpInput"]}
          placeholder="0"
          disabled={busy}
          value={collateralUsd}
          onChange={(e) => {
            const next = e.target.value.replace(/[^0-9.]/g, "").slice(0, 12);
            if (next === "" || /^\d*\.?\d*$/.test(next)) onCollateralChange(next);
          }}
        />
        <span className={styles["staticToken"]}>USDC</span>
      </div>
      <fieldset className={styles["presetRow"]}>
        <legend className={styles["srOnly"]}>Margin presets</legend>
        {MARGIN_PRESETS.map((amt) => (
          <button
            key={amt}
            type="button"
            disabled={busy}
            className={cx(styles["presetChip"], collateralUsd === amt && styles["presetChipOn"])}
            onClick={() => onCollateralChange(amt)}
          >
            ${amt === "1000" ? "1,000" : amt}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
