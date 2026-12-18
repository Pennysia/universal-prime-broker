"use client";

import type { Offer } from "@upb/core/model/offer";
import { cx } from "../../lib/ui/cx";
import styles from "./BuyBox.module.css";
import type { SpotTradeMode } from "./SpotAdvancedPanel";
import { shouldSuggestSmartFill } from "./spot-advanced-math";

const SPOT_MODES: readonly { readonly id: SpotTradeMode; readonly label: string }[] = [
  { id: "swap", label: "Swap" },
  { id: "limit", label: "Limit" },
  { id: "dca", label: "DCA" },
  { id: "smart_fill", label: "Smart Fill" },
];

export interface SpotModeBarProps {
  readonly mode: SpotTradeMode;
  readonly offer: Offer | null;
  readonly locked: boolean;
  readonly onChange: (mode: SpotTradeMode) => void;
}

/** Compact Spot execution mode selector (`Swap | Limit | Smart Fill`) + high-impact suggestion. */
export function SpotModeBar({ mode, offer, locked, onChange }: SpotModeBarProps) {
  const suggest = mode === "swap" && shouldSuggestSmartFill(offer);
  return (
    <div className={styles["orderTypeBar"]}>
      <fieldset className={styles["laneGroup"]}>
        <legend className={styles["srOnly"]}>Spot execution mode</legend>
        {SPOT_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            disabled={locked}
            aria-pressed={mode === m.id}
            className={cx(styles["laneBtn"], mode === m.id && styles["laneBtnOn"])}
            onClick={() => onChange(m.id)}
          >
            {m.label}
          </button>
        ))}
      </fieldset>
      {suggest ? (
        <button
          type="button"
          className={styles["tpslToggleOn"]}
          onClick={() => onChange("smart_fill")}
        >
          High impact · Split
        </button>
      ) : null}
    </div>
  );
}
