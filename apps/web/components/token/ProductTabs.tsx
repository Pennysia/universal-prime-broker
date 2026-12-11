"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ProductTabs.module.css";

export type ProductTabId = "offers" | "about" | "safety";

const TAB_ORDER: readonly ProductTabId[] = ["offers", "about", "safety"];

export interface ProductTabsProps {
  readonly offerCount: number;
  readonly offers: ReactNode;
  readonly about: ReactNode;
  readonly safety: ReactNode;
  readonly defaultTab?: ProductTabId;
}

/**
 * Product detail tabs under the price chart: Offers (with live count badge), About, and Safety.
 * Every tabpanel stays mounted with `hidden` when inactive so SSR markup includes all sections
 * and tab switching is instantaneous with zero layout shift.
 */
export function ProductTabs({
  offerCount,
  offers,
  about,
  safety,
  defaultTab = "offers",
}: ProductTabsProps) {
  const [tab, setTab] = useState<ProductTabId>(defaultTab);
  const refs = useRef<Record<ProductTabId, HTMLButtonElement | null>>({
    offers: null,
    about: null,
    safety: null,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_ORDER.indexOf(tab);
    const total = TAB_ORDER.length;
    const next =
      event.key === "ArrowRight"
        ? TAB_ORDER[(idx + 1) % total]
        : event.key === "ArrowLeft"
          ? TAB_ORDER[(idx - 1 + total) % total]
          : event.key === "Home"
            ? TAB_ORDER[0]
            : event.key === "End"
              ? TAB_ORDER[total - 1]
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setTab(next);
    refs.current[next]?.focus();
  };

  const panels: readonly { id: ProductTabId; label: string; body: ReactNode }[] = [
    { id: "offers", label: "Offers", body: offers },
    { id: "about", label: "About", body: about },
    { id: "safety", label: "Safety", body: safety },
  ];

  return (
    <div className={styles["wrap"]}>
      <div
        className={styles["tablist"]}
        role="tablist"
        aria-label="Token sections"
        onKeyDown={onKeyDown}
      >
        {panels.map(({ id, label }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              ref={(el) => {
                refs.current[id] = el;
              }}
              id={`pd-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`pd-panel-${id}`}
              tabIndex={active ? 0 : -1}
              className={cx(styles["tab"], active && styles["tabOn"])}
              onClick={() => setTab(id)}
            >
              <span>{label}</span>
              {id === "offers" && offerCount > 0 ? (
                <span className={styles["count"]}>{offerCount}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {panels.map(({ id, body }) => (
        <section
          key={id}
          id={`pd-panel-${id}`}
          role="tabpanel"
          aria-labelledby={`pd-tab-${id}`}
          className={styles["panel"]}
          hidden={tab !== id}
        >
          {body}
        </section>
      ))}
    </div>
  );
}
