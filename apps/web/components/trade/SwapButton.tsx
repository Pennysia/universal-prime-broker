import type { CtaAction, CtaState } from "../../lib/trade/cta";
import styles from "./SwapButton.module.css";

export interface SwapButtonProps {
  state: CtaState;
  /** Called with the action the button showed; the handler re-asserts ctaState before acting. */
  onAction: (action: CtaAction) => void;
}

/** The one trade button; its label, state and action all come from ctaState. */
export function SwapButton({ state, onAction }: SwapButtonProps) {
  return (
    <div className={styles["wrap"]}>
      <button
        type="button"
        className={styles["button"]}
        disabled={!state.enabled}
        onClick={() => {
          if (state.enabled) onAction(state.action);
        }}
      >
        {state.label}
      </button>
      {state.reason !== null ? <p className={styles["reason"]}>{state.reason}</p> : null}
    </div>
  );
}
