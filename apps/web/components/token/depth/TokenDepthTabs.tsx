"use client";

/**
 * Tabbed token intelligence panel combining Markets (Pools), Trades, Holders, and Depth
 * with WAI-ARIA keyboard navigation and lazy tab activation so inactive tabs do not fire
 * upstream requests until visited (or hydrated with initial data).
 */

import { type KeyboardEvent, useRef, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import styles from "./Depth.module.css";
import { TokenDepthCard } from "./TokenDepthCard";
import { TokenHoldersCard } from "./TokenHoldersCard";
import { TokenPoolsTable } from "./TokenPoolsTable";
import { TokenTradesTable } from "./TokenTradesTable";
import type {
  TokenDepthResponse,
  TokenHoldersResponse,
  TokenPoolsResponse,
  TokenTradesResponse,
} from "./types";

export type DepthTabId = "pools" | "trades" | "holders" | "depth";

const TAB_ITEMS: readonly { readonly id: DepthTabId; readonly label: string }[] = [
  { id: "pools", label: "Markets" },
  { id: "trades", label: "Trades" },
  { id: "holders", label: "Holders" },
  { id: "depth", label: "Depth" },
];

export interface TokenDepthTabsProps {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals?: number | null;
  readonly defaultTab?: DepthTabId;
  readonly initialPools?: TokenPoolsResponse | null;
  readonly initialTrades?: TokenTradesResponse | null;
  readonly initialHolders?: TokenHoldersResponse | null;
  readonly initialDepth?: TokenDepthResponse | null;
  readonly nowMs?: number;
  readonly className?: string;
}

export function TokenDepthTabs({
  mint,
  symbol,
  decimals = null,
  defaultTab = "pools",
  initialPools = null,
  initialTrades = null,
  initialHolders = null,
  initialDepth = null,
  nowMs,
  className,
}: TokenDepthTabsProps) {
  const [tab, setTab] = useState<DepthTabId>(defaultTab);
  const [visited, setVisited] = useState<ReadonlySet<DepthTabId>>(() => {
    const initial = new Set<DepthTabId>([defaultTab]);
    if (initialPools !== null) initial.add("pools");
    if (initialTrades !== null) initial.add("trades");
    if (initialHolders !== null) initial.add("holders");
    if (initialDepth !== null) initial.add("depth");
    return initial;
  });

  const refs = useRef<Record<DepthTabId, HTMLButtonElement | null>>({
    pools: null,
    trades: null,
    holders: null,
    depth: null,
  });

  const activate = (next: DepthTabId) => {
    setTab(next);
    setVisited((prev) => {
      if (prev.has(next)) return prev;
      const updated = new Set(prev);
      updated.add(next);
      return updated;
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_ITEMS.findIndex((item) => item.id === tab);
    const total = TAB_ITEMS.length;
    const target =
      event.key === "ArrowRight"
        ? TAB_ITEMS[(idx + 1) % total]
        : event.key === "ArrowLeft"
          ? TAB_ITEMS[(idx - 1 + total) % total]
          : event.key === "Home"
            ? TAB_ITEMS[0]
            : event.key === "End"
              ? TAB_ITEMS[total - 1]
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    activate(target.id);
    refs.current[target.id]?.focus();
  };

  return (
    <div className={cx(styles["tabsWrap"], className)}>
      <div
        className={styles["tablist"]}
        role="tablist"
        aria-label={`${symbol} market intelligence`}
        onKeyDown={onKeyDown}
      >
        {TAB_ITEMS.map(({ id, label }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              ref={(el) => {
                refs.current[id] = el;
              }}
              id={`depth-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`depth-panel-${id}`}
              tabIndex={active ? 0 : -1}
              className={cx(styles["tab"], active && styles["tabActive"])}
              onClick={() => activate(id)}
            >
              {label}
            </button>
          );
        })}
      </div>

      <section
        id="depth-panel-pools"
        role="tabpanel"
        aria-labelledby="depth-tab-pools"
        className={styles["tabPanel"]}
        hidden={tab !== "pools"}
      >
        {visited.has("pools") ? (
          <TokenPoolsTable mint={mint} symbol={symbol} initialData={initialPools} />
        ) : null}
      </section>

      <section
        id="depth-panel-trades"
        role="tabpanel"
        aria-labelledby="depth-tab-trades"
        className={styles["tabPanel"]}
        hidden={tab !== "trades"}
      >
        {visited.has("trades") ? (
          <TokenTradesTable mint={mint} symbol={symbol} initialData={initialTrades} nowMs={nowMs} />
        ) : null}
      </section>

      <section
        id="depth-panel-holders"
        role="tabpanel"
        aria-labelledby="depth-tab-holders"
        className={styles["tabPanel"]}
        hidden={tab !== "holders"}
      >
        {visited.has("holders") ? (
          <TokenHoldersCard mint={mint} symbol={symbol} initialData={initialHolders} />
        ) : null}
      </section>

      <section
        id="depth-panel-depth"
        role="tabpanel"
        aria-labelledby="depth-tab-depth"
        className={styles["tabPanel"]}
        hidden={tab !== "depth"}
      >
        {visited.has("depth") ? (
          <TokenDepthCard
            mint={mint}
            symbol={symbol}
            decimals={decimals}
            initialData={initialDepth}
          />
        ) : null}
      </section>
    </div>
  );
}
