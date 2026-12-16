import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createPerpsOrderbookHub } from "./book-hub";
import type { BookSocketLike } from "./book-hub-ws";
import { createPerpsBookStreamService } from "./book-stream";
import type { PerpsOrderbookLoader, PerpsOrderbookResponse } from "./orderbook";
import { createPerpsPreviewStreamService } from "./preview-stream";
import type { PerpsVenueRegistry } from "./venues";

class MockSocket implements BookSocketLike {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  private listeners = new Map<string, ((ev?: unknown) => void)[]>();

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  addEventListener(type: "open" | "close" | "error", fn: () => void): void;
  addEventListener(type: "message", fn: (event: { data: unknown }) => void): void;
  addEventListener(type: string, fn: ((ev: { data: unknown }) => void) | (() => void)): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn as (ev?: unknown) => void);
    this.listeners.set(type, list);
  }
  emitOpen(): void {
    this.readyState = 1;
    for (const fn of this.listeners.get("open") ?? []) fn();
  }
  emitMessage(payload: unknown): void {
    const data = typeof payload === "string" ? payload : JSON.stringify(payload);
    for (const fn of this.listeners.get("message") ?? []) fn({ data });
  }
  emitClose(): void {
    this.readyState = 3;
    for (const fn of this.listeners.get("close") ?? []) fn();
  }
}

describe("PerpsOrderbookHub and SSE book stream", () => {
  it("consolidates Pacifica + Hyperliquid WS updates, throttles bursts to 250ms, and cleans up after linger", () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const sockets = new Map<string, MockSocket>();
    const hub = createPerpsOrderbookHub({
      clock,
      timers,
      log: captureLog(),
      lingerMs: 5_000,
      createSocket(url) {
        const s = new MockSocket();
        sockets.set(url, s);
        return s;
      },
    });

    const received: PerpsOrderbookResponse[] = [];
    const unsub = hub.subscribe("SOL", undefined, (b) => received.push(b));
    expect(hub.watcherCount()).toBe(1);

    const pacifica = sockets.get("wss://ws.pacifica.fi/ws");
    const hyperliquid = sockets.get("wss://api.hyperliquid.xyz/ws");
    expect(pacifica).toBeDefined();
    expect(hyperliquid).toBeDefined();
    pacifica?.emitOpen();
    hyperliquid?.emitOpen();

    pacifica?.emitMessage({
      channel: "book",
      data: {
        s: "SOL",
        l: [[{ p: "100.00", a: "10", n: 1 }], [{ p: "100.10", a: "12", n: 2 }]],
      },
    });
    expect(received).toHaveLength(1);
    expect(received[0]?.venues).toEqual(["pacifica"]);
    expect(received[0]?.bids[0]?.price).toBe(100);

    // Burst within 250ms throttle window coalesces into one consolidated update at +250ms.
    hyperliquid?.emitMessage({
      channel: "l2Book",
      data: {
        coin: "SOL",
        levels: [[{ px: "100.02", sz: "5", n: 1 }], [{ px: "100.08", sz: "7", n: 1 }]],
      },
    });
    expect(received).toHaveLength(1);

    timers.tick(250);
    expect(received).toHaveLength(2);
    expect(received[1]?.venues).toEqual(["pacifica", "hyperliquid"]);
    expect(received[1]?.bids[0]?.price).toBe(100.02);
    expect(received[1]?.asks[0]?.price).toBe(100.08);

    // Stale snapshots (> 15s) fail closed to null.
    clock.advance(20_000);
    expect(hub.snapshot("SOL")).toBeNull();

    // Unsubscribe triggers linger cleanup and closes upstream sockets.
    unsub();
    expect(hub.watcherCount()).toBe(0);
    timers.tick(5_000);
    expect(pacifica?.closed).toBe(true);
    expect(hyperliquid?.closed).toBe(true);
  });

  it("streams live book frames over SSE and unsubscribes immediately on abort", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const sockets = new Map<string, MockSocket>();
    const hub = createPerpsOrderbookHub({
      clock,
      timers,
      log: captureLog(),
      createSocket(url) {
        const s = new MockSocket();
        sockets.set(url, s);
        return s;
      },
    });
    const loader: PerpsOrderbookLoader = {
      async load(symbol) {
        return {
          symbol,
          mode: "l2",
          venue: "pacifica",
          venues: ["pacifica"],
          bids: [{ price: 99.5, size: 4, total: 4 }],
          asks: [{ price: 99.6, size: 6, total: 6 }],
          midPrice: 99.55,
          spreadBps: 10.05,
          observedAt: clock.now(),
          source: "pacifica",
          reason: null,
        };
      },
    };
    const svc = createPerpsBookStreamService({ hub, loader, clock, timers, log: captureLog() });
    const ac = new AbortController();
    const res = svc.stream(
      { req: { signal: ac.signal } as Request, signal: ac.signal },
      { symbol: "SOL" },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(svc.clientCount()).toBe(1);

    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    const first = await reader?.read();
    const second = await reader?.read();
    const text = dec.decode(first?.value) + dec.decode(second?.value);
    expect(text).toContain("retry: 2000");
    expect(text).toContain("event: book");
    expect(text).toContain('"midPrice":99.55');

    ac.abort();
    expect(svc.clientCount()).toBe(0);
    hub.stop();
  });

  it("merges non-WS venues (Phoenix/Bulk/Aster/Backpack) into All snapshots and streams live previews with WS mid overlay", async () => {
    const clock = fixedClock(unixMs(1_797_000_000_000));
    const timers = fakeTimers(clock);
    const sockets = new Map<string, MockSocket>();
    const hub = createPerpsOrderbookHub({
      clock,
      timers,
      log: captureLog(),
      createSocket(url) {
        const s = new MockSocket();
        sockets.set(url, s);
        return s;
      },
    });
    hub.updateVenueBook("SOL", "phoenix", {
      bids: [{ price: 101.0, size: 8 }],
      asks: [{ price: 101.2, size: 6 }],
    });
    hub.updateVenueBook("SOL", "bulk", {
      bids: [{ price: 100.9, size: 4 }],
      asks: [{ price: 101.3, size: 5 }],
    });
    const allSnap = hub.snapshot("SOL");
    expect(allSnap?.venues).toEqual(["phoenix", "bulk"]);
    expect(allSnap?.bids[0]?.price).toBe(101.0);
    expect(hub.venueBook("SOL", "phoenix")?.book.bids[0]?.price).toBe(101.0);

    const venues: PerpsVenueRegistry = {
      async fetchVenue(v) {
        return {
          ok: true,
          venue: v,
          markets: [
            {
              symbol: "SOL",
              venue: v,
              markPriceUsd: "100.00",
              indexPriceUsd: "100.00",
              fundingRateHourlyBps: 0.1,
              openInterestUsd: "1000000",
              maxLeverage: 20,
              minNotionalUsd: "10",
              takerFeeBps: 3.5,
              maintenanceMarginBps: 50,
              observedAt: clock.now(),
              source: { venue: v, endpoint: "test" },
            },
          ],
        };
      },
      async listAll(_s, list = ["phoenix"]) {
        return Promise.all(list.map((v) => this.fetchVenue(v, new AbortController().signal)));
      },
    };
    const previewSvc = createPerpsPreviewStreamService({
      venues,
      config: {
        perpsEnabled: true,
        allowedVenues: ["phoenix"],
        maxLeverage: 20,
        maxNotionalUsd: 50_000,
      },
      bookHub: hub,
      clock,
      timers,
      log: captureLog(),
    });
    const ac = new AbortController();
    const res = previewSvc.stream(
      { req: { signal: ac.signal } as Request, signal: ac.signal },
      { symbol: "SOL", side: "long", collateralUsd: "100", leverage: 5 },
    );
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    const dec = new TextDecoder();
    const chunk1 = dec.decode((await reader?.read())?.value);
    const chunk2 = dec.decode((await reader?.read())?.value);
    // Live phoenix ask book ($101.2 x 10 SOL) fills the $500 long directly (walked L2 VWAP).
    expect(chunk1 + chunk2).toContain("event: preview");
    expect(chunk1 + chunk2).toContain('"entryPriceUsd":"101.2"');
    ac.abort();
    expect(previewSvc.clientCount()).toBe(0);
    hub.stop();
  });
});
