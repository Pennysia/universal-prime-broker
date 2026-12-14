"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";

export interface AdminSwitchProps {
  readonly id?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  readonly label: string;
  readonly onLabel?: string;
  readonly offLabel?: string;
  readonly showStateText?: boolean;
  readonly onChange: (next: boolean) => void;
}

/**
 * Full-button clickable animated toggle switch matching Pennysia's hairline tactile controls.
 * Entire button surface toggles state; works cleanly with keyboard, mouse, and touch.
 */
export function AdminSwitch({
  id,
  checked,
  disabled = false,
  busy = false,
  label,
  onLabel = "Active",
  offLabel = "Paused",
  showStateText = false,
  onChange,
}: AdminSwitchProps) {
  const isDisabled = disabled || busy;

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={isDisabled}
      className={cx(
        styles["switchBtn"],
        checked && styles["switchBtnOn"],
        busy && styles["switchBtnBusy"],
        showStateText && styles["switchBtnLabeled"],
      )}
      onClick={() => {
        if (!isDisabled) onChange(!checked);
      }}
    >
      <span className={styles["switchTrack"]} aria-hidden="true">
        <span className={styles["switchThumb"]} />
      </span>
      {showStateText ? (
        <span className={styles["switchText"]}>{checked ? onLabel : offLabel}</span>
      ) : null}
    </button>
  );
}
