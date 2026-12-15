"use client";

/**
 * Pure-SVG clickable circular event pins (`ChartEventSvgPins`) and detail popover (`ChartEventPopover`)
 * for token price charts (both Pennysia and TradingView chart modes).
 */
import { useEffect } from "react";
import { cx } from "../../../lib/ui/cx";
import { formatUtcTime, safeEventHref } from "../../markets/calendar-model";
import { safeNewsImageUrl } from "../../markets/intelligence-types";
import styles from "./ChartEvents.module.css";
import type { ChartEventCluster } from "./chart-events";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatClusterDate(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}, ${formatUtcTime(ms)}`;
}

export interface ChartEventSvgPinsProps {
  readonly clusters: readonly ChartEventCluster[];
  readonly baseY: number;
  readonly padTop: number;
  readonly selectedId: string | null;
  readonly onSelect: (cluster: ChartEventCluster) => void;
}

/** Circular clickable event markers pinned cleanly along the bottom of the price plot. */
export function ChartEventSvgPins({
  clusters,
  baseY,
  padTop,
  selectedId,
  onSelect,
}: ChartEventSvgPinsProps) {
  if (clusters.length === 0) return null;
  const cy = baseY - 12;

  return (
    <g aria-label="Token news and catalyst markers">
      {clusters.map((cluster) => {
        const active = selectedId === cluster.id;
        const count = cluster.events.length;
        const topTitle = cluster.events[0]?.title ?? "Token event";
        const guideTop = Math.max(padTop, Math.min(cy - 10, cluster.priceY));
        return (
          <a
            key={cluster.id}
            href={`#event-${encodeURIComponent(cluster.id)}`}
            className={cx(styles["pinGroup"], active && styles["pinActive"])}
            aria-label={`${count} ${count === 1 ? "event" : "events"}: ${topTitle}`}
            onPointerMove={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelect(cluster);
            }}
          >
            {active ? (
              <line
                x1={cluster.x}
                x2={cluster.x}
                y1={guideTop}
                y2={cy - 10}
                className={cx(styles["pinGuide"], cluster.hasListing && styles["pinGuideListing"])}
              />
            ) : null}
            <circle
              cx={cluster.x}
              cy={cy}
              r={9.5}
              className={cx(styles["pinRing"], cluster.hasListing && styles["pinRingListing"])}
            />
            {count > 1 ? (
              <text
                x={cluster.x}
                y={cy + 3.5}
                textAnchor="middle"
                className={cx(styles["pinCount"], cluster.hasListing && styles["pinCountListing"])}
              >
                {count > 9 ? "9+" : count}
              </text>
            ) : (
              <path
                d={`M${cluster.x - 3.2} ${cy - 2.2}h6.4M${cluster.x - 3.2} ${cy + 0.6}h6.4M${cluster.x - 3.2} ${cy + 3.2}h4`}
                className={cx(styles["pinGlyph"], cluster.hasListing && styles["pinGlyphListing"])}
              />
            )}
          </a>
        );
      })}
    </g>
  );
}

export interface ChartEventPopoverProps {
  readonly symbol: string;
  readonly clusters: readonly ChartEventCluster[];
  readonly selectedIndex: number;
  readonly onSelectIndex: (idx: number) => void;
  readonly onClose: () => void;
}

/** Popover card showing news & listing catalysts for the clicked circular chart marker. */
export function ChartEventPopover({
  symbol,
  clusters,
  selectedIndex,
  onSelectIndex,
  onClose,
}: ChartEventPopoverProps) {
  const cluster = clusters[selectedIndex] ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (cluster === null) return null;

  return (
    <aside className={styles["popover"]} aria-label={`${symbol} chart events`}>
      <div className={styles["popHead"]}>
        <div className={styles["popTitleRow"]}>
          <span className={styles["popBadge"]}>
            {cluster.events.length} {cluster.events.length === 1 ? "Event" : "Events"}
          </span>
          <span className={styles["popTime"]}>{formatClusterDate(cluster.timestamp)}</span>
        </div>

        <div className={styles["popActions"]}>
          {clusters.length > 1 ? (
            <>
              <button
                type="button"
                className={styles["popBtn"]}
                aria-label="Previous event marker"
                disabled={selectedIndex <= 0}
                onClick={() => onSelectIndex(selectedIndex - 1)}
              >
                ‹
              </button>
              <button
                type="button"
                className={styles["popBtn"]}
                aria-label="Next event marker"
                disabled={selectedIndex >= clusters.length - 1}
                onClick={() => onSelectIndex(selectedIndex + 1)}
              >
                ›
              </button>
            </>
          ) : null}
          <button
            type="button"
            className={styles["popBtn"]}
            aria-label="Close events"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      <ul className={styles["popList"]}>
        {cluster.events.map((ev) => {
          const href = safeEventHref(ev.url);
          const thumb = safeNewsImageUrl(ev.imageUrl);
          return (
            <li key={ev.id} className={styles["popItem"]}>
              {thumb !== null ? (
                // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
                <img
                  src={thumb}
                  alt=""
                  width={52}
                  height={36}
                  className={styles["popThumb"]}
                  loading="lazy"
                />
              ) : null}
              <div className={styles["popBody"]}>
                {href !== null ? (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles["popLink"]}
                  >
                    {ev.title} ↗
                  </a>
                ) : (
                  <span className={styles["popLink"]}>{ev.title}</span>
                )}
                <div className={styles["popMeta"]}>
                  {ev.kind === "listing" ? (
                    <span className={styles["popKindListing"]}>CoinGecko Listing</span>
                  ) : (
                    <span>{ev.sourceName ?? "CoinGecko News"}</span>
                  )}
                  <span>· {formatUtcTime(ev.timestamp)}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export function ChartEventsBar({
  totalEvents,
  visibleClusters,
  eventsOn,
  range,
  onToggle,
  onExpandRange,
}: {
  readonly totalEvents: number;
  readonly visibleClusters: number;
  readonly eventsOn: boolean;
  readonly range: string;
  readonly onToggle: () => void;
  readonly onExpandRange: () => void;
}) {
  if (totalEvents === 0) return null;
  return (
    <div className={styles["eventsStrip"]}>
      <button
        type="button"
        aria-pressed={eventsOn}
        className={cx(styles["eventsToggle"], eventsOn && styles["eventsToggleOn"])}
        onClick={onToggle}
      >
        <span className={styles["eventsDot"]} aria-hidden="true" />
        <span>Events ({visibleClusters > 0 ? visibleClusters : totalEvents})</span>
      </button>
      {eventsOn && visibleClusters === 0 && range === "1H" ? (
        <button type="button" className={styles["eventsToggle"]} onClick={onExpandRange}>
          Show {totalEvents} recent events on 1W →
        </button>
      ) : null}
    </div>
  );
}
