"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./ProductTabs.module.css";

export type ProductTabId =
  | "offers"
  | "about"
  | "perps"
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

const DEFAULT_OFFERS_HINT = "Choose a token and enter an amount to see offers.";

export interface ProductTabsProps {
  readonly offers?: ReactNode;
  readonly offersEnabled?: boolean;
  readonly offersCount?: number;
  readonly offersDisabledHint?: string;
  readonly about: ReactNode;
  readonly perps?: ReactNode;
  readonly perpsCount?: number;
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
 * Token detail tabs beneath the price chart: Offers (left of About, disabled with tooltip until
 * a quotable amount is entered; auto-activates when an amount is entered and returns to About
 * when cleared), About (default when no amount), Tokenomics, Security, Holders, Financials,
 * Pools, Trades, and My orders.
 */
export function ProductTabs({
  offers,
  offersEnabled = true,
  offersCount = 0,
  offersDisabledHint = DEFAULT_OFFERS_HINT,
  about,
  perps,
  perpsCount = 0,
  tokenomics,
  holders,
  financials,
  pools,
  trades,
  safety,
  safetyExtra,
  orders,
  defaultTab,
}: ProductTabsProps) {
  const canUseOffers = offers !== undefined && offersEnabled;
  const initialTab: ProductTabId = defaultTab ?? (canUseOffers ? "offers" : "about");
  const [tab, setTab] = useState<ProductTabId>(initialTab);
  const [visited, setVisited] = useState<ReadonlySet<ProductTabId>>(() => new Set([initialTab]));
  const hadOffersEnabled = useRef(canUseOffers);
  const refs = useRef<Partial<Record<ProductTabId, HTMLButtonElement | null>>>({});

  const activate = (next: ProductTabId) => {
    setTab(next);
    setVisited((prev) => {
      if (prev.has(next)) return prev;
      const updated = new Set(prev);
      updated.add(next);
      return updated;
    });
  };

  useEffect(() => {
    if (canUseOffers && !hadOffersEnabled.current) {
      setTab("offers");
      setVisited((prev) => {
        if (prev.has("offers")) return prev;
        const updated = new Set(prev);
        updated.add("offers");
        return updated;
      });
    } else if (!canUseOffers && hadOffersEnabled.current) {
      setTab((prev) => (prev === "offers" ? "about" : prev));
    }
    hadOffersEnabled.current = canUseOffers;
  }, [canUseOffers]);

  const offersLabel = offersCount > 0 ? `Offers (${offersCount})` : "Offers";
  const perpsLabel = perpsCount > 0 ? `Perps (${perpsCount})` : "Perps";

  const panels: readonly {
    readonly id: ProductTabId;
    readonly label: string;
    readonly body: ReactNode;
  }[] = [
    ...(offers !== undefined ? [{ id: "offers" as const, label: offersLabel, body: offers }] : []),
    { id: "about" as const, label: "About", body: about },
    ...(perps !== undefined ? [{ id: "perps" as const, label: perpsLabel, body: perps }] : []),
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

  const isDisabled = (id: ProductTabId) => id === "offers" && !offersEnabled;
  const usable = panels.filter((item) => !isDisabled(item.id));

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

  const showOffersHint = offers !== undefined && !offersEnabled;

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
            const disabled = isDisabled(id);
            const active = tab === id && !disabled;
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
                onClick={() => {
                  if (!disabled) activate(id);
                }}
              >
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        {showOffersHint ? (
          <span id="pd-offers-hint" role="tooltip" className={styles["offersTip"]}>
            {offersDisabledHint}
          </span>
        ) : null}
      </div>

      {panels.map(({ id, body }) => {
        const disabled = isDisabled(id);
        const isCurrent = tab === id && !disabled;
        const shouldMount = id === "offers" ? offersEnabled : !LAZY_TABS.has(id) || visited.has(id);
        const extra = id === "safety" && safetyExtra !== undefined && visited.has("safety");
        return (
          <section
            key={id}
            id={`pd-panel-${id}`}
            role="tabpanel"
            aria-labelledby={`pd-tab-${id}`}
            className={styles["panel"]}
            hidden={!isCurrent}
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
