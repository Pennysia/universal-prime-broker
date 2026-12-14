"use client";

import { cx } from "../../lib/ui/cx";
import styles from "./pages.module.css";

export type ViewMode = "grid" | "list";

/** Segmented Grid / List switcher matching homepage Explore; clicking anywhere toggles view. */
export function LayoutToggle({
  value,
  onChange,
}: {
  readonly value: ViewMode;
  readonly onChange: (next: ViewMode) => void;
}) {
  const toggle = () => onChange(value === "grid" ? "list" : "grid");

  return (
    <fieldset
      className={cx(styles["segmented"], value === "list" && styles["segmentedList"])}
      data-active={value}
      aria-label="Layout"
    >
      <button
        type="button"
        className={cx(styles["segBtn"], value === "grid" && styles["segBtnActive"])}
        aria-pressed={value === "grid"}
        aria-label="Card grid"
        onClick={toggle}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </svg>
      </button>
      <button
        type="button"
        className={cx(styles["segBtn"], value === "list" && styles["segBtnActive"])}
        aria-pressed={value === "list"}
        aria-label="Table list"
        onClick={toggle}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
      </button>
    </fieldset>
  );
}
