"use client";

import { useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import { CategoryMenu, MarketSearch } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import styles from "./providers.module.css";

export type ProviderTabId = "all" | "aggregator" | "rfq" | "amm" | "direct" | "perps";

export const PROVIDER_TABS: readonly {
  readonly id: ProviderTabId;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "aggregator", label: "Aggregators" },
  { id: "rfq", label: "Market makers" },
  { id: "amm", label: "AMM pools" },
  { id: "direct", label: "Direct AMMs" },
  { id: "perps", label: "Perps" },
];

const TAB_SET: ReadonlySet<string> = new Set(PROVIDER_TABS.map((t) => t.id));

export function parseProvidersUrl(search: string): {
  readonly tab: ProviderTabId;
  readonly liveOnly: boolean;
} {
  const qs = new URLSearchParams(search);
  const rawTab = (qs.get("tab") ?? "").trim().toLowerCase();
  const rawLive = (qs.get("live") ?? "").trim().toLowerCase();
  return {
    tab: TAB_SET.has(rawTab) ? (rawTab as ProviderTabId) : "all",
    liveOnly: rawLive === "1" || rawLive === "true",
  };
}

export function buildProvidersUrl(tab: ProviderTabId, liveOnly: boolean): string {
  const qs = new URLSearchParams();
  if (tab !== "all") qs.set("tab", tab);
  if (liveOnly) qs.set("live", "1");
  const q = qs.toString();
  return q.length > 0 ? `/providers?${q}` : "/providers";
}

export interface ProvidersToolbarProps {
  readonly tab: ProviderTabId;
  readonly query: string;
  readonly liveOnly: boolean;
  readonly onSelectTab: (next: ProviderTabId) => void;
  readonly onQuery: (next: string) => void;
  readonly onLiveOnly: (next: boolean) => void;
}

/**
 * Sticky `/providers` toolbar mirroring `/explore`: capsule tabs on desktop, category dropdown
 * on mobile, expandable search, and `Live only` toggle. Suppresses the global navbar while stuck.
 */
export function ProvidersToolbar({
  tab,
  query,
  liveOnly,
  onSelectTab,
  onQuery,
  onLiveOnly,
}: ProvidersToolbarProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    let frame = 0;
    const syncStuck = () => {
      frame = 0;
      const el = sentinelRef.current;
      if (!el) return;
      const nextStuck = el.getBoundingClientRect().top <= 0;
      setStuck(nextStuck);
      setHeaderSuppressed(nextStuck);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(syncStuck);
    };
    syncStuck();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      setHeaderSuppressed(false);
    };
  }, []);

  return (
    <>
      <div ref={sentinelRef} className={styles["stickySentinel"]} aria-hidden="true" />
      <div
        className={cx(styles["stickyBar"], stuck && styles["stickyBarStuck"])}
        data-stuck={stuck ? "true" : undefined}
      >
        <div className={styles["barLeft"]}>
          <CategoryMenu options={PROVIDER_TABS} value={tab} onChange={onSelectTab} />
          <fieldset className={styles["tabCapsules"]} aria-label="Filter providers by category">
            {PROVIDER_TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["tabCapsule"], active && styles["tabCapsuleActive"])}
                  onClick={() => onSelectTab(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        <div className={styles["barTools"]}>
          <MarketSearch
            query={query}
            onQuery={onQuery}
            placeholder="Search providers"
            ariaLabel="Search providers"
            regionLabel="Providers"
          />
          <span className={styles["barDivider"]} aria-hidden="true" />
          <label className={cx(styles["liveToggle"], liveOnly && styles["liveToggleOn"])}>
            <input
              type="checkbox"
              className={styles["liveInput"]}
              checked={liveOnly}
              onChange={(e) => onLiveOnly(e.target.checked)}
            />
            <span className={styles["liveBox"]} aria-hidden="true">
              {liveOnly ? (
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              ) : null}
            </span>
            <span className={styles["liveLabel"]}>Live only</span>
          </label>
        </div>
      </div>
    </>
  );
}
