"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ProductTabs.module.css";

export type ProductTabId =
  | "offers"
  | "markets"
  | "trades"
  | "holders"
  | "depth"
  | "about"
  | "safety";

const LAZY_TABS: ReadonlySet<ProductTabId> = new Set(["markets", "trades", "holders", "depth"]);

export interface ProductTabsProps {
  readonly offerCount: number;
  readonly offers: ReactNode;
  readonly markets?: ReactNode;
  readonly trades?: ReactNode;
  readonly holders?: ReactNode;
  readonly depth?: ReactNode;
  readonly about: ReactNode;
  readonly safety: ReactNode;
  readonly defaultTab?: ProductTabId;
}

/**
 * Product detail tabs under the price chart: Offers (with live count badge), optional live
 * intelligence tabs (Markets, Trades, Holders, Depth), About, and Safety.
 * Core tabs stay SSR-mounted with `hidden`; intelligence tabs mount lazily on first visit.
 */
export function ProductTabs({
  offerCount,
  offers,
  markets,
  trades,
  holders,
  depth,
  about,
  safety,
  defaultTab = "offers",
}: ProductTabsProps) {
  const [tab, setTab] = useState<ProductTabId>(defaultTab);
  const [visited, setVisited] = useState<ReadonlySet<ProductTabId>>(() => new Set([defaultTab]));
  const refs = useRef<Partial<Record<ProductTabId, HTMLButtonElement | null>>>({});

  const panels: readonly {
    readonly id: ProductTabId;
    readonly label: string;
    readonly body: ReactNode;
  }[] = [
    { id: "offers" as const, label: "Offers", body: offers },
    ...(markets !== undefined ? [{ id: "markets" as const, label: "Markets", body: markets }] : []),
    ...(trades !== undefined ? [{ id: "trades" as const, label: "Trades", body: trades }] : []),
    ...(holders !== undefined ? [{ id: "holders" as const, label: "Holders", body: holders }] : []),
    ...(depth !== undefined ? [{ id: "depth" as const, label: "Depth", body: depth }] : []),
    { id: "about" as const, label: "About", body: about },
    { id: "safety" as const, label: "Safety", body: safety },
  ];

  const activate = (next: ProductTabId) => {
    setTab(next);
    setVisited((prev) => {
      if (prev.has(next)) return prev;
      const updated = new Set(prev);
      updated.add(next);
      return updated;
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = panels.findIndex((item) => item.id === tab);
    const total = panels.length;
    const next =
      event.key === "ArrowRight"
        ? panels[(idx + 1) % total]?.id
        : event.key === "ArrowLeft"
          ? panels[(idx - 1 + total) % total]?.id
          : event.key === "Home"
            ? panels[0]?.id
            : event.key === "End"
              ? panels[total - 1]?.id
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    activate(next);
    refs.current[next]?.focus();
  };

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
              onClick={() => activate(id)}
            >
              <span>{label}</span>
              {id === "offers" && offerCount > 0 ? (
                <span className={styles["count"]}>{offerCount}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {panels.map(({ id, body }) => {
        const shouldMount = !LAZY_TABS.has(id) || visited.has(id);
        return (
          <section
            key={id}
            id={`pd-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`pd-tab-${id}`}
            className={styles["panel"]}
            hidden={tab !== id}
          >
            {shouldMount ? body : null}
          </section>
        );
      })}
    </div>
  );
}
