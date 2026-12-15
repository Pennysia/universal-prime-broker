"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import exploreStyles from "../home/Explore.module.css";
import { CategoryMenu, MarketSearch } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import styles from "./providers.module.css";

export type ProviderTabId =
  | "all"
  | "aggregator"
  | "rfq"
  | "amm"
  | "direct"
  | "perps"
  | "track-record";
export type ProvidersViewMode = "list" | "grid";
export type ProvidersSectionId = "venues" | "track-record";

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
  { id: "track-record", label: "Track record" },
];

const TAB_SET: ReadonlySet<string> = new Set(PROVIDER_TABS.map((t) => t.id));

export function parseProvidersUrl(search: string): {
  readonly section: ProvidersSectionId;
  readonly tab: ProviderTabId;
  readonly liveOnly: boolean;
  readonly view: ProvidersViewMode;
} {
  const qs = new URLSearchParams(search);
  const rawSection = (qs.get("section") ?? "").trim().toLowerCase();
  const rawTab = (qs.get("venue") ?? qs.get("tab") ?? "").trim().toLowerCase();
  const rawLive = (qs.get("live") ?? "").trim().toLowerCase();
  const rawView = (qs.get("view") ?? "").trim().toLowerCase();
  const isTrack = rawSection === "track-record" || rawTab === "track-record";
  const tab: ProviderTabId = isTrack
    ? "track-record"
    : TAB_SET.has(rawTab)
      ? (rawTab as ProviderTabId)
      : "all";
  return {
    section: isTrack ? "track-record" : "venues",
    tab,
    liveOnly: rawLive === "1" || rawLive === "true",
    view: rawView === "list" ? "list" : "grid",
  };
}

export function buildProvidersUrl(
  tab: ProviderTabId,
  liveOnly: boolean,
  view: ProvidersViewMode = "grid",
  section: ProvidersSectionId = "venues",
): string {
  const qs = new URLSearchParams();
  qs.set("tab", "providers");
  if (section === "track-record" || tab === "track-record") {
    qs.set("section", "track-record");
  } else {
    if (tab !== "all") qs.set("venue", tab);
    if (liveOnly) qs.set("live", "1");
    if (view === "list") qs.set("view", "list");
  }
  return `/explore?${qs.toString()}`;
}

export interface ProvidersToolbarProps {
  readonly tab: ProviderTabId;
  readonly query: string;
  readonly liveOnly: boolean;
  readonly view: ProvidersViewMode;
  readonly onSelectTab: (next: ProviderTabId) => void;
  readonly onQuery: (next: string) => void;
  readonly onLiveOnly: (next: boolean) => void;
  readonly onView: (next: ProvidersViewMode) => void;
}

/**
 * Sticky `/providers` toolbar mirroring `/explore`: capsule tabs on desktop, category dropdown
 * on mobile, expandable search, animated Cards/List toggle, and `Live only` filter.
 */
export function ProvidersToolbar({
  tab,
  query,
  liveOnly,
  view,
  onSelectTab,
  onQuery,
  onLiveOnly,
  onView,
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

  const toggleView = () => onView(view === "grid" ? "list" : "grid");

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
                <Fragment key={item.id}>
                  {item.id === "track-record" ? (
                    <span className={styles["tabCatDivider"]} aria-hidden="true" />
                  ) : null}
                  <button
                    type="button"
                    aria-pressed={active}
                    className={cx(styles["tabCapsule"], active && styles["tabCapsuleActive"])}
                    onClick={() => onSelectTab(item.id)}
                  >
                    {item.label}
                  </button>
                </Fragment>
              );
            })}
          </fieldset>
        </div>

        {tab !== "track-record" ? (
          <div className={styles["barTools"]}>
            <MarketSearch
              query={query}
              onQuery={onQuery}
              placeholder="Search providers"
              ariaLabel="Search providers"
              regionLabel="Providers"
            />
            <fieldset
              className={cx(
                exploreStyles["toggle"],
                view === "list" && exploreStyles["toggleList"],
                styles["layoutToggle"],
              )}
              data-active={view}
              aria-label="Provider layout"
            >
              <button
                type="button"
                className={cx(
                  exploreStyles["toggleBtn"],
                  styles["layoutToggleBtn"],
                  view === "grid" && exploreStyles["toggleActive"],
                )}
                aria-label="Grid view"
                aria-pressed={view === "grid"}
                onClick={toggleView}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="4" y="4" width="7" height="7" rx="1.5" />
                  <rect x="13" y="4" width="7" height="7" rx="1.5" />
                  <rect x="4" y="13" width="7" height="7" rx="1.5" />
                  <rect x="13" y="13" width="7" height="7" rx="1.5" />
                </svg>
              </button>
              <button
                type="button"
                className={cx(
                  exploreStyles["toggleBtn"],
                  styles["layoutToggleBtn"],
                  view === "list" && exploreStyles["toggleActive"],
                )}
                aria-label="List view"
                aria-pressed={view === "list"}
                onClick={toggleView}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </fieldset>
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
        ) : null}
      </div>
    </>
  );
}
