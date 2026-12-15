import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import {
  buildMonthGrid,
  buildRollingStrip,
  filterCalendarEvents,
  groupEventsByDay,
  type MarketCalendarEventWire,
} from "./calendar-model";
import { MarketsCalendarSection } from "./MarketsCalendarSection";
import { parseMarketsSectionFromUrl } from "./MarketsHub";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const NOW = Date.UTC(2026, 11, 15, 14, 0, 0);

const SAMPLE_EVENTS: readonly MarketCalendarEventWire[] = [
  {
    id: "news:1",
    kind: "news",
    title: "Solana network hits new TPS record",
    url: "https://example.com/sol-tps",
    sourceName: "CoinDesk",
    author: "Alice",
    imageUrl: null,
    timestamp: Date.UTC(2026, 11, 15, 13, 0, 0),
    dayKey: "2026-12-15",
    solana: true,
    tokens: [{ symbol: "SOL", name: "Solana", mint: SOL_MINT, coingeckoId: "solana" }],
  },
  {
    id: "listing:1",
    kind: "listing",
    title: "Nova Token (NOVA) listed on CoinGecko",
    url: "https://www.coingecko.com/en/coins/nova",
    sourceName: "CoinGecko Listings",
    author: null,
    imageUrl: null,
    timestamp: Date.UTC(2026, 11, 14, 9, 30, 0),
    dayKey: "2026-12-14",
    solana: false,
    tokens: [{ symbol: "NOVA", name: "Nova Token", mint: null, coingeckoId: "nova" }],
  },
];

describe("Markets Calendar & Catalysts tab", () => {
  it("filters by kind/watchlist, builds 14-day strip, groups by day, and generates UTC month grid", () => {
    expect(parseMarketsSectionFromUrl("?tab=calendar", "")).toBe("calendar");
    expect(parseMarketsSectionFromUrl("", "#calendar")).toBe("calendar");
    expect(parseMarketsSectionFromUrl("", "#events")).toBe("calendar");

    expect(filterCalendarEvents(SAMPLE_EVENTS, "news", "all", new Set())).toHaveLength(1);
    expect(filterCalendarEvents(SAMPLE_EVENTS, "listing", "all", new Set())).toHaveLength(1);
    expect(filterCalendarEvents(SAMPLE_EVENTS, "solana", "all", new Set())).toHaveLength(1);
    expect(
      filterCalendarEvents(SAMPLE_EVENTS, "all", "watchlist", new Set([SOL_MINT])),
    ).toHaveLength(1);

    const groups = groupEventsByDay(SAMPLE_EVENTS, NOW);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.label).toContain("Today");
    expect(groups[1]?.label).toContain("Yesterday");

    const strip = buildRollingStrip(SAMPLE_EVENTS, NOW, 14);
    expect(strip).toHaveLength(14);
    expect(strip[13]?.isToday).toBe(true);
    expect(strip[13]?.newsCount).toBe(1);

    const grid = buildMonthGrid(2026, 11, SAMPLE_EVENTS, "2026-12-15");
    expect(grid.length).toBeGreaterThanOrEqual(35);
    const dec15 = grid.find((c) => c.dayKey === "2026-12-15");
    expect(dec15?.isToday).toBe(true);
    expect(dec15?.newsCount).toBe(1);
  });

  it("renders MarketsCalendarSection with Timeline strip, filters, links, and zero inline styles", () => {
    const html = markup(
      <MarketsCalendarSection
        initialCalendar={{ events: SAMPLE_EVENTS, observedAt: NOW, source: "coingecko" }}
        nowMs={NOW}
      />,
    );
    for (const s of [
      "Calendar &amp; Catalysts",
      ">News &amp; Catalysts<",
      ">New Listings<",
      ">Solana<",
      ">Timeline<",
      ">Month<",
      "Solana network hits new TPS record",
      "Nova Token (NOVA) listed on CoinGecko",
      'href="/t/SOL"',
    ]) {
      expect(html).toContain(s);
    }
    expect(html).not.toMatch(/ style\s*=/);
  });
});
