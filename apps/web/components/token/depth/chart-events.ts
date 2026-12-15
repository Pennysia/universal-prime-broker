"use client";

/**
 * Token chart event fetcher & SVG timeline clustering for CoinGecko-powered event markers.
 * Fetches `/api/v1/tokens/:mint/events` once per mint (5m in-memory cache) and clusters events
 * falling within the visible chart time range into non-overlapping circular pins.
 */
import { useEffect, useState } from "react";
import type { MarketCalendarEventWire } from "../../markets/calendar-model";

export interface TokenEventsWire {
  readonly coingeckoId: string | null;
  readonly symbol: string | null;
  readonly events: readonly MarketCalendarEventWire[];
  readonly observedAt: number;
  readonly source: "coingecko" | null;
}

export interface TimelinePoint {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

export interface ChartEventCluster {
  readonly id: string;
  readonly x: number;
  readonly priceY: number;
  readonly timestamp: number;
  readonly events: readonly MarketCalendarEventWire[];
  readonly hasListing: boolean;
}

const CACHE_TTL_MS = 5 * 60_000;
const eventCache = new Map<
  string,
  { readonly storedAt: number; readonly events: readonly MarketCalendarEventWire[] }
>();

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Projects real token events onto a plotted chart's SVG X range and clusters nearby pins. */
export function projectChartEventClusters(
  events: readonly MarketCalendarEventWire[],
  points: readonly TimelinePoint[],
  xMin: number,
  xMax: number,
  clusterGapPx = 28,
): ChartEventCluster[] {
  if (events.length === 0 || points.length < 2 || xMax <= xMin) return [];
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [];
  const tMin = first.t;
  const tMax = last.t;
  const span = tMax - tMin;
  if (span <= 0) return [];

  const padMs = Math.max(60_000, span * 0.04);
  const inWindow = events
    .filter((ev) => ev.timestamp >= tMin - padMs && ev.timestamp <= tMax + padMs)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (inWindow.length === 0) return [];

  const nearestY = (ts: number): number => {
    let best = first;
    let bestDiff = Math.abs(first.t - ts);
    for (let i = 1; i < points.length; i += 1) {
      const pt = points[i];
      if (!pt) continue;
      const diff = Math.abs(pt.t - ts);
      if (diff < bestDiff) {
        best = pt;
        bestDiff = diff;
      }
    }
    return best.y;
  };

  const clusters: {
    xSum: number;
    x: number;
    priceY: number;
    timestamp: number;
    events: MarketCalendarEventWire[];
    hasListing: boolean;
  }[] = [];

  for (const ev of inWindow) {
    const frac = Math.max(0, Math.min(1, (ev.timestamp - tMin) / span));
    const px = round1(xMin + frac * (xMax - xMin));
    const py = nearestY(ev.timestamp);
    const prev = clusters[clusters.length - 1];
    if (prev !== undefined && Math.abs(px - prev.x) < clusterGapPx) {
      prev.events.push(ev);
      prev.xSum += px;
      prev.x = round1(prev.xSum / prev.events.length);
      prev.priceY = py;
      prev.timestamp = ev.timestamp;
      if (ev.kind === "listing") prev.hasListing = true;
    } else {
      clusters.push({
        xSum: px,
        x: px,
        priceY: py,
        timestamp: ev.timestamp,
        events: [ev],
        hasListing: ev.kind === "listing",
      });
    }
  }

  return clusters.map((c, idx) => ({
    id: `${c.events[0]?.id ?? idx}-${c.events.length}`,
    x: Math.max(xMin + 10, Math.min(xMax - 10, c.x)),
    priceY: c.priceY,
    timestamp: c.timestamp,
    events: [...c.events].sort((a, b) => b.timestamp - a.timestamp),
    hasListing: c.hasListing,
  }));
}

/** Loads real CoinGecko news/listing events for a token mint (cached 5m in memory). */
export function useTokenChartEvents(
  mint: string,
  initialEvents?: readonly MarketCalendarEventWire[],
): readonly MarketCalendarEventWire[] {
  const [events, setEvents] = useState<readonly MarketCalendarEventWire[]>(() => {
    if (initialEvents !== undefined) return initialEvents;
    const hit = eventCache.get(mint);
    return hit !== undefined && Date.now() - hit.storedAt < CACHE_TTL_MS ? hit.events : [];
  });

  useEffect(() => {
    if (initialEvents !== undefined) {
      setEvents(initialEvents);
      return;
    }
    const hit = eventCache.get(mint);
    if (hit !== undefined && Date.now() - hit.storedAt < CACHE_TTL_MS) {
      setEvents(hit.events);
      return;
    }
    const ctrl = new AbortController();
    fetch(`/api/v1/tokens/${encodeURIComponent(mint)}/events`, {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<TokenEventsWire>) : null))
      .then((body) => {
        if (ctrl.signal.aborted || body === null || !Array.isArray(body.events)) return;
        eventCache.set(mint, { storedAt: Date.now(), events: body.events });
        setEvents(body.events);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [mint, initialEvents]);

  return events;
}
