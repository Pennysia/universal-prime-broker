"use client";

import Link from "next/link";
import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import {
  buildMonthGrid,
  type CalendarDayGroup,
  calendarTokenHref,
  formatMonthHeading,
  formatUtcTime,
  type MarketCalendarEventWire,
  safeEventHref,
} from "./calendar-model";
import styles from "./MarketsCalendar.module.css";

const DAY_PREVIEW_CAP = 6;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function CalendarEventRow({ event }: { readonly event: MarketCalendarEventWire }) {
  const href = safeEventHref(event.url);
  const solTokens = event.tokens.filter((t) => calendarTokenHref(t) !== null).slice(0, 4);

  return (
    <li className={styles["eventRow"]}>
      <div className={styles["eventMain"]}>
        <span
          className={cx(
            styles["kindBar"],
            event.kind === "listing" ? styles["kindBarListing"] : styles["kindBarNews"],
          )}
          aria-hidden="true"
        />
        <div className={styles["eventBody"]}>
          {href !== null ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["eventTitle"]}
            >
              {event.title}
            </a>
          ) : (
            <span className={styles["eventTitle"]}>{event.title}</span>
          )}
          <div className={styles["eventMeta"]}>
            <span>{formatUtcTime(event.timestamp)}</span>
            {event.sourceName ? <span>· {event.sourceName}</span> : null}
            {event.solana ? <span className={styles["solTag"]}>Solana</span> : null}
            {solTokens.length > 0 ? (
              <span className={styles["tokenChips"]}>
                {solTokens.map((tok) => {
                  const tokHref = calendarTokenHref(tok);
                  if (tokHref === null) return null;
                  return (
                    <Link
                      key={`${event.id}-${tok.coingeckoId}`}
                      href={tokHref}
                      className={styles["tokenChip"]}
                      prefetch={false}
                    >
                      {tok.symbol}
                    </Link>
                  );
                })}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

export function CalendarTimelineView({
  groups,
  selectedDay,
}: {
  readonly groups: readonly CalendarDayGroup[];
  readonly selectedDay: string | null;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const visibleGroups =
    selectedDay !== null ? groups.filter((g) => g.dayKey === selectedDay) : groups.slice(0, 14);

  if (visibleGroups.length === 0) {
    return (
      <div className={styles["dayCard"]}>
        <p className={styles["empty"]}>No CoinGecko events match this day and filter.</p>
      </div>
    );
  }

  return (
    <div className={styles["timeline"]}>
      {visibleGroups.map((group) => {
        const isOpen = expanded.has(group.dayKey) || selectedDay !== null;
        const shown = isOpen ? group.events : group.events.slice(0, DAY_PREVIEW_CAP);
        const hiddenCount = group.events.length - shown.length;
        return (
          <div key={group.dayKey} className={styles["dayCard"]}>
            <div className={styles["dayCardHead"]}>
              <h3 className={styles["dayCardTitle"]}>{group.label}</h3>
              <div className={styles["dayCardCounts"]}>
                {group.newsCount > 0 ? (
                  <span className={styles["countBadge"]}>
                    <span className={styles["dotNews"]} aria-hidden="true" />
                    {group.newsCount} news
                  </span>
                ) : null}
                {group.listingCount > 0 ? (
                  <span className={styles["countBadge"]}>
                    <span className={styles["dotListing"]} aria-hidden="true" />
                    {group.listingCount} {group.listingCount === 1 ? "listing" : "listings"}
                  </span>
                ) : null}
              </div>
            </div>
            <ul className={styles["eventList"]}>
              {shown.map((ev) => (
                <CalendarEventRow key={ev.id} event={ev} />
              ))}
            </ul>
            {hiddenCount > 0 ? (
              <div className={styles["showMoreRow"]}>
                <button
                  type="button"
                  className={styles["showMoreBtn"]}
                  onClick={() =>
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      next.add(group.dayKey);
                      return next;
                    })
                  }
                >
                  Show {hiddenCount} more events
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function CalendarMonthView({
  events,
  todayKey,
  selectedDay,
  onSelectDay,
  initialYear,
  initialMonth,
}: {
  readonly events: readonly MarketCalendarEventWire[];
  readonly todayKey: string;
  readonly selectedDay: string;
  readonly onSelectDay: (dayKey: string) => void;
  readonly initialYear: number;
  readonly initialMonth: number;
}) {
  const [cursor, setCursor] = useState({ year: initialYear, month: initialMonth });
  const cells = buildMonthGrid(cursor.year, cursor.month, events, todayKey);
  const selectedEvents = events.filter((ev) => ev.dayKey === selectedDay);

  const shiftMonth = (delta: number) => {
    setCursor((prev) => {
      const nextDate = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: nextDate.getUTCFullYear(), month: nextDate.getUTCMonth() };
    });
  };

  return (
    <div className={styles["monthSplit"]}>
      <div className={styles["monthCard"]}>
        <div className={styles["monthNav"]}>
          <div className={styles["monthNavGroup"]}>
            <button
              type="button"
              className={styles["navBtn"]}
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
            >
              ‹
            </button>
            <button
              type="button"
              className={styles["navBtn"]}
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
            >
              ›
            </button>
            <span className={styles["monthTitle"]}>
              {formatMonthHeading(cursor.year, cursor.month)}
            </span>
          </div>
          <button
            type="button"
            className={styles["navBtn"]}
            onClick={() => {
              setCursor({ year: initialYear, month: initialMonth });
              onSelectDay(todayKey);
            }}
          >
            Today
          </button>
        </div>

        <div className={styles["dowRow"]} aria-hidden="true">
          {WEEKDAYS.map((d) => (
            <span key={d} className={styles["dowCell"]}>
              {d}
            </span>
          ))}
        </div>

        <div className={styles["monthGrid"]}>
          {cells.map((cell) => {
            const active = cell.dayKey === selectedDay;
            return (
              <button
                key={cell.dayKey}
                type="button"
                aria-pressed={active}
                aria-label={`${cell.dayKey}: ${cell.events.length} events`}
                className={cx(
                  styles["dayCell"],
                  !cell.inMonth && styles["dayCellMuted"],
                  active && styles["dayCellSelected"],
                )}
                onClick={() => onSelectDay(cell.dayKey)}
              >
                <span className={styles["cellTop"]}>
                  <span className={cell.isToday ? styles["cellToday"] : undefined}>
                    {cell.dayNum}
                  </span>
                  {cell.events.length > 0 ? (
                    <span className={styles["cellTotal"]}>{cell.events.length}</span>
                  ) : null}
                </span>
                {cell.events.length > 0 ? (
                  <span className={styles["cellPills"]}>
                    {cell.newsCount > 0 ? (
                      <span className={styles["cellMini"]}>
                        <span className={styles["dotNews"]} aria-hidden="true" />
                        {cell.newsCount} news
                      </span>
                    ) : null}
                    {cell.listingCount > 0 ? (
                      <span className={styles["cellMini"]}>
                        <span className={styles["dotListing"]} aria-hidden="true" />
                        {cell.listingCount} {cell.listingCount === 1 ? "listing" : "listings"}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <aside className={styles["briefCard"]} aria-label={`Events for ${selectedDay}`}>
        <div className={styles["dayCardHead"]}>
          <h3 className={styles["dayCardTitle"]}>{selectedDay}</h3>
          <span className={styles["dayCardCounts"]}>
            {selectedEvents.length} {selectedEvents.length === 1 ? "event" : "events"}
          </span>
        </div>
        <div className={styles["briefBody"]}>
          {selectedEvents.length === 0 ? (
            <p className={styles["empty"]}>No CoinGecko events recorded on this date.</p>
          ) : (
            <ul className={styles["eventList"]}>
              {selectedEvents.map((ev) => (
                <CalendarEventRow key={ev.id} event={ev} />
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
