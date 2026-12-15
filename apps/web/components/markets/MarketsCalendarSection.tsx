"use client";

import { useEffect, useMemo, useState } from "react";
import { useBookmarks } from "../../lib/market/bookmarks";
import { cx } from "../../lib/ui/cx";
import {
  buildRollingStrip,
  type CalendarKindFilter,
  type CalendarScopeFilter,
  type CalendarViewMode,
  filterCalendarEvents,
  groupEventsByDay,
  type MarketCalendarWire,
  utcDayKeyOf,
} from "./calendar-model";
import styles from "./MarketsCalendar.module.css";
import { CalendarMonthView, CalendarTimelineView } from "./MarketsCalendarViews";

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

const KIND_OPTIONS: readonly { readonly id: CalendarKindFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "news", label: "News & Catalysts" },
  { id: "listing", label: "New Listings" },
  { id: "solana", label: "Solana" },
];

export interface MarketsCalendarSectionProps {
  readonly initialCalendar?: MarketCalendarWire | null;
  readonly nowMs?: number;
  readonly fetchFn?: typeof fetch;
}

/**
 * `/markets` Calendar & Catalysts section powered by live CoinGecko `/news` and `/coins/list/new`.
 * Defaults to a scannable Timeline with an interactive 14-day density strip and offers a Month Grid
 * paired with a full Day Briefing panel (no clipped `+N more` boxes).
 */
export function MarketsCalendarSection({
  initialCalendar,
  nowMs,
  fetchFn = defaultFetch,
}: MarketsCalendarSectionProps) {
  const [calendar, setCalendar] = useState<MarketCalendarWire | null>(initialCalendar ?? null);
  const [loading, setLoading] = useState(initialCalendar === undefined);
  const [kind, setKind] = useState<CalendarKindFilter>("all");
  const [scope, setScope] = useState<CalendarScopeFilter>("all");
  const [view, setView] = useState<CalendarViewMode>("timeline");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const bookmarks = useBookmarks();

  useEffect(() => {
    if (initialCalendar !== undefined) return;
    const ctrl = new AbortController();
    setLoading(true);
    fetchFn("/api/v1/market/calendar", {
      headers: { accept: "application/json" },
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<MarketCalendarWire>) : null))
      .then((body) => {
        if (!ctrl.signal.aborted && body !== null && Array.isArray(body.events)) {
          setCalendar(body);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [initialCalendar, fetchFn]);

  const effectiveNow = nowMs && nowMs > 0 ? nowMs : (calendar?.observedAt ?? Date.now());
  const todayKey = utcDayKeyOf(effectiveNow);
  const todayDate = new Date(effectiveNow);
  const allEvents = calendar?.events ?? [];

  const filtered = useMemo(
    () => filterCalendarEvents(allEvents, kind, scope, bookmarks.ids),
    [allEvents, kind, scope, bookmarks.ids],
  );
  const dayGroups = useMemo(
    () => groupEventsByDay(filtered, effectiveNow),
    [filtered, effectiveNow],
  );
  const strip = useMemo(
    () => buildRollingStrip(filtered, effectiveNow, 14),
    [filtered, effectiveNow],
  );

  return (
    <section id="calendar" className={styles["section"]} aria-labelledby="calendar-heading">
      <div className={styles["head"]}>
        <div className={styles["headLeft"]}>
          <h2 id="calendar-heading">Calendar &amp; Catalysts</h2>
          <p className={styles["sub"]}>
            Live CoinGecko token listings &amp; market-moving news catalysts · UTC
          </p>
        </div>
      </div>

      <div className={styles["toolbar"]}>
        <fieldset className={styles["pillRow"]} aria-label="Filter calendar events">
          {KIND_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={kind === opt.id}
              className={cx(styles["pill"], kind === opt.id && styles["pillActive"])}
              onClick={() => setKind(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </fieldset>

        <div className={styles["toolbarRight"]}>
          <fieldset className={styles["seg"]} aria-label="Token scope">
            {(
              [
                ["all", "All tokens"],
                ["watchlist", "Watchlist"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={scope === id}
                className={cx(styles["segBtn"], scope === id && styles["segBtnActive"])}
                onClick={() => setScope(id)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <fieldset className={styles["seg"]} aria-label="Calendar layout">
            {(
              [
                ["timeline", "Timeline"],
                ["month", "Month"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                className={cx(styles["segBtn"], view === id && styles["segBtnActive"])}
                onClick={() => setView(id)}
              >
                {label}
              </button>
            ))}
          </fieldset>
        </div>
      </div>

      {loading && allEvents.length === 0 ? (
        <div className={styles["dayCard"]}>
          <p className={styles["empty"]}>Loading CoinGecko listings &amp; news catalysts…</p>
        </div>
      ) : view === "timeline" ? (
        <>
          <fieldset className={styles["stripWrap"]} aria-label="Last 14 days activity">
            <button
              type="button"
              aria-pressed={selectedDay === null}
              className={cx(styles["stripChip"], selectedDay === null && styles["stripChipActive"])}
              onClick={() => setSelectedDay(null)}
            >
              <span className={styles["stripDow"]}>All</span>
              <span className={styles["stripNum"]}>14d</span>
              <span className={styles["stripDots"]}>{filtered.length}</span>
            </button>
            {strip.map((d) => {
              const active = selectedDay === d.dayKey;
              return (
                <button
                  key={d.dayKey}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${d.dayKey}: ${d.total} events`}
                  className={cx(styles["stripChip"], active && styles["stripChipActive"])}
                  onClick={() => setSelectedDay(active ? null : d.dayKey)}
                >
                  <span className={styles["stripDow"]}>{d.isToday ? "Today" : d.weekday}</span>
                  <span className={styles["stripNum"]}>{d.dayNum}</span>
                  <span className={styles["stripDots"]}>
                    {d.newsCount > 0 ? (
                      <span className={styles["dotNews"]} aria-hidden="true" />
                    ) : null}
                    {d.listingCount > 0 ? (
                      <span className={styles["dotListing"]} aria-hidden="true" />
                    ) : null}
                    <span>{d.total}</span>
                  </span>
                </button>
              );
            })}
          </fieldset>
          <CalendarTimelineView groups={dayGroups} selectedDay={selectedDay} />
        </>
      ) : (
        <CalendarMonthView
          events={filtered}
          todayKey={todayKey}
          selectedDay={selectedDay ?? todayKey}
          onSelectDay={(d) => setSelectedDay(d)}
          initialYear={todayDate.getUTCFullYear()}
          initialMonth={todayDate.getUTCMonth()}
        />
      )}
    </section>
  );
}
