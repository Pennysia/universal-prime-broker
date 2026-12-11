"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ProductTabs.module.css";

export type ProductTabId = "offers" | "about" | "markets" | "safety" | "trades";

const LAZY_TABS: ReadonlySet<ProductTabId> = new Set(["markets", "trades"]);

export interface ProductTabsProps {
  readonly offerCount: number;
  readonly hasAmount?: boolean;
  readonly offers: ReactNode;
  readonly about: ReactNode;
  readonly markets?: ReactNode;
  readonly safety: ReactNode;
  readonly safetyExtra?: ReactNode;
  readonly trades?: ReactNode;
  readonly defaultTab?: ProductTabId;
}

/**
 * Product detail tabs under the price chart: Offers, About, Markets, Safety checks, Transactions.
 * - Without an amount, Offers is disabled (with a hover tooltip explaining why) and About is open.
 * - Entering an amount auto-switches to Offers; clearing it returns from Offers to About.
 * - Markets, Transactions, and `safetyExtra` mount lazily on first visit; core panels stay SSR-mounted.
 */
export function ProductTabs({
  offerCount,
  hasAmount = true,
  offers,
  about,
  markets,
  safety,
  safetyExtra,
  trades,
  defaultTab,
}: ProductTabsProps) {
  const initialTab: ProductTabId = defaultTab ?? (hasAmount ? "offers" : "about");
  const [tab, setTab] = useState<ProductTabId>(initialTab);
  const [visited, setVisited] = useState<ReadonlySet<ProductTabId>>(() => new Set([initialTab]));
  const prevHasAmount = useRef(hasAmount);
  const refs = useRef<Partial<Record<ProductTabId, HTMLButtonElement | null>>>({});

  useEffect(() => {
    if (hasAmount && !prevHasAmount.current) {
      setTab("offers");
      setVisited((prev) => (prev.has("offers") ? prev : new Set([...prev, "offers"])));
    }
    if (!hasAmount && prevHasAmount.current) {
      setTab((current) => (current === "offers" ? "about" : current));
    }
    prevHasAmount.current = hasAmount;
  }, [hasAmount]);

  const panels: readonly {
    readonly id: ProductTabId;
    readonly label: string;
    readonly body: ReactNode;
  }[] = [
    { id: "offers" as const, label: "Offers", body: offers },
    { id: "about" as const, label: "About", body: about },
    ...(markets !== undefined ? [{ id: "markets" as const, label: "Markets", body: markets }] : []),
    { id: "safety" as const, label: "Safety checks", body: safety },
    ...(trades !== undefined
      ? [{ id: "trades" as const, label: "Transactions", body: trades }]
      : []),
  ];

  const isOff = (id: ProductTabId) => id === "offers" && !hasAmount;
  const usable = panels.filter((panel) => !isOff(panel.id));

  const activate = (next: ProductTabId) => {
    if (isOff(next)) return;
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
      usable.findIndex((item) => item.id === tab),
    );
    const total = usable.length;
    if (total === 0) return;
    const next =
      event.key === "ArrowRight"
        ? usable[(idx + 1) % total]?.id
        : event.key === "ArrowLeft"
          ? usable[(idx - 1 + total) % total]?.id
          : event.key === "Home"
            ? usable[0]?.id
            : event.key === "End"
              ? usable[total - 1]?.id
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
            const disabled = isOff(id);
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
                aria-disabled={disabled || undefined}
                aria-describedby={disabled ? "pd-offers-hint" : undefined}
                tabIndex={active ? 0 : -1}
                className={cx(
                  styles["tab"],
                  active && styles["tabOn"],
                  disabled && styles["tabOff"],
                )}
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
        {!hasAmount ? (
          <span id="pd-offers-hint" role="tooltip" className={styles["offersTip"]}>
            Choose a token and enter an amount to see offers.
          </span>
        ) : null}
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
