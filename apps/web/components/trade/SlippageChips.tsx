import { SLIPPAGE_CHOICES_BPS } from "../../lib/trade/store";
import styles from "./SlippageChips.module.css";

/** 30 → "0.3 %", 100 → "1 %". */
export function slippageLabel(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = (bps % 100).toString().padStart(2, "0").replace(/0+$/, "");
  return rest === "" ? `${whole} %` : `${whole}.${rest} %`;
}

export interface SlippageChipsProps {
  value: number;
  disabled?: boolean;
  onChange: (bps: number) => void;
}

/** The slippage that sets the signed minimum: 0.3 %, 0.5 % or 1 %. */
export function SlippageChips({ value, disabled = false, onChange }: SlippageChipsProps) {
  return (
    <fieldset className={styles["group"]} aria-label="Slippage">
      <span className={styles["label"]}>Slippage</span>
      {SLIPPAGE_CHOICES_BPS.map((bps) => (
        <button
          key={bps}
          type="button"
          className={styles["chip"]}
          aria-pressed={bps === value}
          disabled={disabled}
          onClick={() => onChange(bps)}
        >
          {slippageLabel(bps)}
        </button>
      ))}
    </fieldset>
  );
}
