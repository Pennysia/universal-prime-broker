"use client";

import type { ExecutionMode } from "@upb/core/contract/order";
import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";

export interface ExecutionLaneToggleProps {
  readonly value: ExecutionMode;
  readonly disabled?: boolean;
  readonly onChange: (mode: ExecutionMode) => void;
}

/**
 * Compact 2-pill execution-lane selector for Solana on-chain orders:
 * - Standard: Helius SWQOS-only (0.000005 SOL tip)
 * - MEV Protect: Helius Sender Max multi-path (Helius + Jito + Harmonic + Rakurai · 0.001 SOL tip)
 */
export function ExecutionLaneToggle({
  value,
  disabled = false,
  onChange,
}: ExecutionLaneToggleProps) {
  return (
    <fieldset className={styles["laneGroup"]}>
      <legend className={styles["srOnly"]}>Execution lane</legend>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={value === "standard"}
        title="Standard SWQOS lane (0.000005 SOL tip)"
        className={cx(styles["laneBtn"], value === "standard" && styles["laneBtnOn"])}
        onClick={() => onChange("standard")}
      >
        Standard
      </button>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={value === "mev_protect"}
        title="MEV Protect via Helius Sender Max (Jito + Harmonic + Rakurai · 0.001 SOL tip)"
        className={cx(styles["laneBtn"], value === "mev_protect" && styles["laneBtnMev"])}
        onClick={() => onChange("mev_protect")}
      >
        MEV Protect
      </button>
    </fieldset>
  );
}
