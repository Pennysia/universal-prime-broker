"use client";

import type { KeyboardEvent } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./HeroSpotlight.module.css";

export interface HeroNavBarProps {
  readonly labels: readonly string[];
  readonly active: number;
  readonly prev: number;
  readonly next: number;
  readonly prevLabel: string;
  readonly nextLabel: string;
  readonly onGoTo: (index: number, dir: "next" | "prev") => void;
  readonly onTabsKey: (event: KeyboardEvent<HTMLDivElement>) => void;
}

/** Hero slide switcher bar with Polymarket-style auto-advancing loading pill indicator. */
export function HeroNavBar({
  labels,
  active,
  prev,
  next,
  prevLabel,
  nextLabel,
  onGoTo,
  onTabsKey,
}: HeroNavBarProps) {
  const s = styles;
  return (
    <div className={s["navBar"]}>
      <button
        type="button"
        className={s["navBtn"]}
        onClick={() => onGoTo(prev, "prev")}
        aria-label={`Previous: ${prevLabel}`}
      >
        <span aria-hidden="true">‹</span>
        <span>{prevLabel}</span>
      </button>
      <div className={s["dots"]} role="tablist" aria-label="Hero slides" onKeyDown={onTabsKey}>
        {labels.map((label, i) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-label={`Show ${label}`}
            className={s["dotBtn"]}
            onClick={() => onGoTo(i, i >= active ? "next" : "prev")}
          >
            <span className={cx(s["dotPill"], i === active && s["dotActive"])}>
              {i === active ? (
                <span
                  key={active}
                  className={s["dotFill"]}
                  onAnimationEnd={() => onGoTo(next, "next")}
                />
              ) : null}
            </span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className={cx(s["navBtn"], s["navBtnNext"])}
        onClick={() => onGoTo(next, "next")}
        aria-label={`Next: ${nextLabel}`}
      >
        <span>{nextLabel}</span>
        <span aria-hidden="true">›</span>
      </button>
    </div>
  );
}
