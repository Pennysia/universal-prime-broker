"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ProductTabs.module.css";

export type ProductTabId =
  | "about"
  | "tokenomics"
  | "safety"
  | "holders"
  | "financials"
  | "pools"
  | "trades"
  | "orders";

const LAZY_TABS: ReadonlySet<ProductTabId> = new Set([
  "tokenomics",
  "holders",
  "financials",
  "pools",
  "trades",
]);

export interface ProductTabsProps {
  readonly about: ReactNode;
  readonly tokenomics?: ReactNode;
  readonly holders?: ReactNode;
  readonly financials?: ReactNode;
  readonly pools?: ReactNode;
  readonly trades?: ReactNode;
  readonly safety: ReactNode;
  readonly safetyExtra?: ReactNode;
  readonly orders?: ReactNode;
  readonly defaultTab?: ProductTabId;
}

/**
 * Token detail tabs beneath `Available offers`: About (default), Tokenomics, Security, Holders,
 * Financials, Pools, Trades, and My orders. Heavy data tabs mount lazily on first visit while
 * core panels stay SSR-mounted with `hidden`.
 */
export function ProductTabs({
  about,
  tokenomics,
  holders,
  financials,
  pools,
  trades,
  safety,
  safetyExtra,
  orders,
  defaultTab = "about",
}: ProductTabsProps) {
  const [tab, setTab] = useState<ProductTabId>(defaultTab);
  const [visited, setVisited] = useState<ReadonlySet<ProductTabId>>(() => new Set([defaultTab]));
  const refs = useRef<Partial<Record<ProductTabId, HTMLButtonElement | null>>>({});

  const panels: readonly {
    readonly id: ProductTabId;
    readonly label: string;
    readonly body: ReactNode;
  }[] = [
    { id: "about" as const, label: "About", body: about },
    ...(tokenomics !== undefined
      ? [{ id: "tokenomics" as const, label: "Tokenomics", body: tokenomics }]
      : []),
    { id: "safety" as const, label: "Security", body: safety },
    ...(holders !== undefined ? [{ id: "holders" as const, label: "Holders", body: holders }] : []),
    ...(financials !== undefined
      ? [{ id: "financials" as const, label: "Financials", body: financials }]
      : []),
    ...(pools !== undefined ? [{ id: "pools" as const, label: "Pools", body: pools }] : []),
    ...(trades !== undefined ? [{ id: "trades" as const, label: "Trades", body: trades }] : []),
    ...(orders !== undefined ? [{ id: "orders" as const, label: "My orders", body: orders }] : []),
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
    const idx = Math.max(
      0,
      panels.findIndex((item) => item.id === tab),
    );
    const total = panels.length;
    if (total === 0) return;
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
      <div className={styles["head"]}>
        <div
          className={styles["tablist"]}
          role="tablist"
          aria-label="Token details"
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
              </button>
            );
          })}
        </div>
      </div>

      {panels.map(({ id, body }) => {
        const shouldMount = !LAZY_TABS.has(id) || visited.has(id);
        const extra = id === "safety" && safetyExtra !== undefined && visited.has("safety");
        return (
          <section
            key={id}
            id={`pd-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`pd-tab-${id}`}
            className={styles["panel"]}
            hidden={tab !== id}
          >
            {extra ? (
              <div className={styles["panelStack"]}>
                {body}
                {safetyExtra}
              </div>
            ) : shouldMount ? (
              body
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
