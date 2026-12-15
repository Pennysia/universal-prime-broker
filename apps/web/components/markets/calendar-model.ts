/**
 * Pure data helpers for the Markets Calendar & Catalysts tab (Timeline + Month Grid).
 * All calendar math uses UTC millisecond timestamps directly.
 */
import { tokenPath } from "../../lib/providers/catalog";
import { safeHttpsHref } from "./intelligence-types";

export type CalendarEventKind = "news" | "listing";
export type CalendarKindFilter = "all" | "news" | "listing" | "solana";
export type CalendarScopeFilter = "all" | "watchlist";
export type CalendarViewMode = "timeline" | "month";

export interface CalendarTokenRefWire {
  readonly symbol: string;
  readonly name: string;
  readonly mint: string | null;
  readonly coingeckoId: string;
}

export interface MarketCalendarEventWire {
  readonly id: string;
  readonly kind: CalendarEventKind;
  readonly title: string;
  readonly url: string | null;
  readonly sourceName: string | null;
  readonly author: string | null;
  readonly imageUrl: string | null;
  readonly timestamp: number;
  readonly dayKey: string;
  readonly solana: boolean;
  readonly tokens: readonly CalendarTokenRefWire[];
}

export interface MarketCalendarWire {
  readonly events: readonly MarketCalendarEventWire[];
  readonly observedAt: number;
  readonly source: "coingecko" | null;
}

export interface CalendarDayGroup {
  readonly dayKey: string;
  readonly label: string;
  readonly shortWeekday: string;
  readonly dayNum: number;
  readonly newsCount: number;
  readonly listingCount: number;
  readonly events: readonly MarketCalendarEventWire[];
}

export interface MonthCell {
  readonly dayKey: string;
  readonly dayNum: number;
  readonly inMonth: boolean;
  readonly isToday: boolean;
  readonly events: readonly MarketCalendarEventWire[];
  readonly newsCount: number;
  readonly listingCount: number;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function utcDayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatUtcTime(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} UTC`;
}

export function formatMonthHeading(year: number, monthIdx: number): string {
  return `${MONTHS_FULL[monthIdx] ?? "Month"} ${year}`;
}

export function formatDayHeading(ts: number, todayKey: string, yesterdayKey: string): string {
  const key = utcDayKeyOf(ts);
  const d = new Date(ts);
  const base = `${WEEKDAYS[d.getUTCDay()] ?? ""}, ${MONTHS[d.getUTCMonth()] ?? ""} ${d.getUTCDate()}`;
  if (key === todayKey) return `Today · ${base}`;
  if (key === yesterdayKey) return `Yesterday · ${base}`;
  return base;
}

export function calendarTokenHref(ref: CalendarTokenRefWire): string | null {
  if (ref.mint === null) return null;
  return tokenPath(ref.symbol.length <= 12 && !ref.symbol.includes(" ") ? ref.symbol : ref.mint);
}

export function safeEventHref(url: string | null): string | null {
  return url === null ? null : safeHttpsHref(url);
}

/** Filters calendar events by kind (`all | news | listing | solana`) and optional watchlist mints. */
export function filterCalendarEvents(
  events: readonly MarketCalendarEventWire[],
  kind: CalendarKindFilter,
  scope: CalendarScopeFilter,
  watchlistMints: ReadonlySet<string>,
): MarketCalendarEventWire[] {
  return events.filter((ev) => {
    if (kind === "news" && ev.kind !== "news") return false;
    if (kind === "listing" && ev.kind !== "listing") return false;
    if (kind === "solana" && !ev.solana) return false;
    if (scope === "watchlist") {
      if (!ev.tokens.some((t) => t.mint !== null && watchlistMints.has(t.mint))) return false;
    }
    return true;
  });
}

/** Groups events chronologically by UTC day (newest first). */
export function groupEventsByDay(
  events: readonly MarketCalendarEventWire[],
  nowMs: number,
): CalendarDayGroup[] {
  const todayKey = utcDayKeyOf(nowMs);
  const yesterdayKey = utcDayKeyOf(nowMs - DAY_MS);
  const byDay = new Map<string, MarketCalendarEventWire[]>();
  for (const ev of events) {
    const list = byDay.get(ev.dayKey);
    if (list) list.push(ev);
    else byDay.set(ev.dayKey, [ev]);
  }
  const groups: CalendarDayGroup[] = [];
  for (const [dayKey, list] of byDay) {
    const firstTs = list[0]?.timestamp ?? nowMs;
    const d = new Date(firstTs);
    let newsCount = 0;
    let listingCount = 0;
    for (const item of list) {
      if (item.kind === "news") newsCount += 1;
      else listingCount += 1;
    }
    groups.push({
      dayKey,
      label: formatDayHeading(firstTs, todayKey, yesterdayKey),
      shortWeekday: WEEKDAYS[d.getUTCDay()] ?? "",
      dayNum: d.getUTCDate(),
      newsCount,
      listingCount,
      events: list,
    });
  }
  groups.sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  return groups;
}

/** Builds a rolling 14-day interactive density strip ending on `nowMs` (oldest -> newest). */
export function buildRollingStrip(
  events: readonly MarketCalendarEventWire[],
  nowMs: number,
  days = 14,
): readonly {
  readonly dayKey: string;
  readonly weekday: string;
  readonly dayNum: number;
  readonly isToday: boolean;
  readonly total: number;
  readonly newsCount: number;
  readonly listingCount: number;
}[] {
  const counts = new Map<string, { news: number; listing: number }>();
  for (const ev of events) {
    const cur = counts.get(ev.dayKey) ?? { news: 0, listing: 0 };
    if (ev.kind === "news") cur.news += 1;
    else cur.listing += 1;
    counts.set(ev.dayKey, cur);
  }
  const todayKey = utcDayKeyOf(nowMs);
  const out = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const ms = nowMs - offset * DAY_MS;
    const d = new Date(ms);
    const key = utcDayKeyOf(ms);
    const c = counts.get(key) ?? { news: 0, listing: 0 };
    out.push({
      dayKey: key,
      weekday: WEEKDAYS[d.getUTCDay()] ?? "",
      dayNum: d.getUTCDate(),
      isToday: key === todayKey,
      total: c.news + c.listing,
      newsCount: c.news,
      listingCount: c.listing,
    });
  }
  return out;
}

/** Builds a 35- or 42-cell Sunday-first UTC month grid with attached events. */
export function buildMonthGrid(
  year: number,
  monthIdx: number,
  events: readonly MarketCalendarEventWire[],
  todayKey: string,
): MonthCell[] {
  const byDay = new Map<string, MarketCalendarEventWire[]>();
  for (const ev of events) {
    const list = byDay.get(ev.dayKey);
    if (list) list.push(ev);
    else byDay.set(ev.dayKey, [ev]);
  }
  const firstOfMonth = Date.UTC(year, monthIdx, 1);
  const startDow = new Date(firstOfMonth).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const totalCells = startDow + daysInMonth > 35 ? 42 : 35;
  const cells: MonthCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const cellMs = firstOfMonth + (i - startDow) * DAY_MS;
    const d = new Date(cellMs);
    const dayKey = utcDayKeyOf(cellMs);
    const dayEvents = byDay.get(dayKey) ?? [];
    let newsCount = 0;
    let listingCount = 0;
    for (const item of dayEvents) {
      if (item.kind === "news") newsCount += 1;
      else listingCount += 1;
    }
    cells.push({
      dayKey,
      dayNum: d.getUTCDate(),
      inMonth: d.getUTCMonth() === monthIdx,
      isToday: dayKey === todayKey,
      events: dayEvents,
      newsCount,
      listingCount,
    });
  }
  return cells;
}
