/**
 * Shared upstream WebSocket L2 orderbook hub for live perps streaming.
 * Maintains at most one upstream WebSocket per WS-capable venue (Pacifica & Hyperliquid),
 * subscribes lazily per symbol when SSE clients attach, closes idle subscriptions after 60s,
 * and throttles fan-out to <= 4 snapshots/sec (250ms). Stale feeds (> 15s) drop out.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { ParsedL2Book } from "./adapters/omnichain-book";
import {
  BOOK_LINGER_MS,
  BOOK_MIN_EMIT_MS,
  BOOK_PING_MS,
  BOOK_STALE_MS,
  type BookSocketLike,
  defaultCreateSocket,
  emptyVenueConn,
  HYPERLIQUID_WS_URL,
  PACIFICA_WS_URL,
  parseWsBookFrame,
  RECONNECT_BACKOFF_MS,
  safeClose,
  safeSend,
  type VenueConn,
  venueSubscribeFrame,
  venueUnsubscribeFrame,
  WS_BOOK_VENUES,
  type WsBookVenueId,
} from "./book-hub-ws";
import {
  consolidateBooks,
  type L2PerpsVenueId,
  normalizeBookSymbol,
  type PerpsOrderbookResponse,
} from "./orderbook";

export interface PerpsOrderbookHubOptions {
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly createSocket?: (url: string) => BookSocketLike;
  readonly pacificaWsUrl?: string;
  readonly hyperliquidWsUrl?: string;
  readonly minEmitMs?: number;
  readonly lingerMs?: number;
  readonly staleMs?: number;
}

export type BookListener = (book: PerpsOrderbookResponse) => void;

export interface PerpsOrderbookHub {
  subscribe(symbol: string, venue: L2PerpsVenueId | undefined, listener: BookListener): () => void;
  snapshot(symbol: string, venue?: L2PerpsVenueId): PerpsOrderbookResponse | null;
  supportsWs(venue?: L2PerpsVenueId): boolean;
  watcherCount(): number;
  stop(): void;
}

interface VenueBookEntry {
  book: ParsedL2Book;
  observedAt: UnixMs;
}
interface Subscriber {
  readonly symbol: string;
  readonly venue: L2PerpsVenueId | undefined;
  readonly listener: BookListener;
}
interface EmitState {
  lastEmitAt: number;
  timer: TimerHandle | null;
}

const isWsVenue = (v: L2PerpsVenueId | undefined): v is WsBookVenueId =>
  v === "pacifica" || v === "hyperliquid";
const PING_FRAME = JSON.stringify({ method: "ping" });

export function createPerpsOrderbookHub(options: PerpsOrderbookHubOptions): PerpsOrderbookHub {
  const { clock, timers, log } = options;
  const createSocket = options.createSocket ?? defaultCreateSocket;
  const minEmitMs = options.minEmitMs ?? BOOK_MIN_EMIT_MS;
  const lingerMs = options.lingerMs ?? BOOK_LINGER_MS;
  const staleMs = options.staleMs ?? BOOK_STALE_MS;
  const wsUrls: Record<WsBookVenueId, string> = {
    pacifica: options.pacificaWsUrl ?? PACIFICA_WS_URL,
    hyperliquid: options.hyperliquidWsUrl ?? HYPERLIQUID_WS_URL,
  };

  let stopped = false;
  const subscribers = new Set<Subscriber>();
  const symbolCounts = new Map<string, number>();
  const lingerTimers = new Map<string, TimerHandle>();
  const booksBySymbol = new Map<string, Map<WsBookVenueId, VenueBookEntry>>();
  const emitStates = new Map<string, EmitState>();
  const conns: Record<WsBookVenueId, VenueConn> = {
    pacifica: emptyVenueConn(),
    hyperliquid: emptyVenueConn(),
  };

  function buildSnapshot(symbol: string, venue?: L2PerpsVenueId): PerpsOrderbookResponse | null {
    if (venue !== undefined && !isWsVenue(venue)) return null;
    const perVenue = booksBySymbol.get(symbol);
    if (perVenue === undefined || perVenue.size === 0) return null;
    const now = clock.now();
    const targets: readonly WsBookVenueId[] = venue !== undefined ? [venue] : WS_BOOK_VENUES;
    const fresh: { venue: L2PerpsVenueId; book: ParsedL2Book }[] = [];
    let latestAt: UnixMs = 0 as UnixMs;
    for (const v of targets) {
      const entry = perVenue.get(v);
      if (entry === undefined || now - entry.observedAt > staleMs) continue;
      fresh.push({ venue: v, book: entry.book });
      if (entry.observedAt > latestAt) latestAt = entry.observedAt;
    }
    return fresh.length === 0 ? null : consolidateBooks(symbol, fresh, latestAt);
  }

  function flushEmit(symbol: string): void {
    const state = emitStates.get(symbol);
    if (state !== undefined) {
      state.timer = null;
      state.lastEmitAt = clock.now();
    }
    const cache = new Map<string, PerpsOrderbookResponse | null>();
    for (const sub of [...subscribers]) {
      if (sub.symbol !== symbol) continue;
      const key = sub.venue ?? "all";
      let snap = cache.get(key);
      if (snap === undefined) {
        snap = buildSnapshot(symbol, sub.venue);
        cache.set(key, snap);
      }
      if (snap !== null) sub.listener(snap);
    }
  }

  function scheduleEmit(symbol: string): void {
    const now = clock.now();
    let state = emitStates.get(symbol);
    if (state === undefined) {
      state = { lastEmitAt: 0, timer: null };
      emitStates.set(symbol, state);
    }
    const elapsed = now - state.lastEmitAt;
    if (elapsed >= minEmitMs && state.timer === null) {
      flushEmit(symbol);
      return;
    }
    if (state.timer !== null) return;
    state.timer = timers.setTimeout(() => flushEmit(symbol), Math.max(1, minEmitMs - elapsed));
  }

  function closeVenue(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (conn.reconnectTimer !== null) timers.clearTimeout(conn.reconnectTimer);
    if (conn.pingTimer !== null) timers.clearInterval(conn.pingTimer);
    conn.reconnectTimer = null;
    conn.pingTimer = null;
    const sock = conn.socket;
    conn.socket = null;
    safeClose(sock);
  }

  function scheduleReconnect(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (stopped || conn.reconnectTimer !== null || conn.subscribed.size === 0) return;
    const delay =
      RECONNECT_BACKOFF_MS[Math.min(conn.attempts, RECONNECT_BACKOFF_MS.length - 1)] ?? 30_000;
    conn.attempts += 1;
    log.info("upstream.perps_book_ws_reconnect", { venue, delayMs: delay });
    conn.reconnectTimer = timers.setTimeout(() => {
      conn.reconnectTimer = null;
      ensureVenue(venue);
    }, delay);
  }

  function ensureVenue(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (
      stopped ||
      conn.socket !== null ||
      conn.reconnectTimer !== null ||
      conn.subscribed.size === 0
    ) {
      return;
    }
    let sock: BookSocketLike;
    try {
      sock = createSocket(wsUrls[venue]);
    } catch {
      scheduleReconnect(venue);
      return;
    }
    conn.socket = sock;
    sock.addEventListener("open", () => {
      if (conn.socket !== sock) return;
      conn.attempts = 0;
      for (const sym of conn.subscribed) safeSend(sock, venueSubscribeFrame(venue, sym));
      if (conn.pingTimer !== null) timers.clearInterval(conn.pingTimer);
      conn.pingTimer = timers.setInterval(() => {
        if (conn.socket === sock) safeSend(sock, PING_FRAME);
      }, BOOK_PING_MS);
    });
    sock.addEventListener("message", (event) => {
      if (conn.socket !== sock) return;
      const frame = parseWsBookFrame(venue, event.data);
      if (frame === null) return;
      let perVenue = booksBySymbol.get(frame.symbol);
      if (perVenue === undefined) {
        perVenue = new Map();
        booksBySymbol.set(frame.symbol, perVenue);
      }
      perVenue.set(venue, { book: frame.book, observedAt: clock.now() });
      scheduleEmit(frame.symbol);
    });
    const onDown = () => {
      if (conn.socket !== sock) return;
      closeVenue(venue);
      if (!stopped && conn.subscribed.size > 0) scheduleReconnect(venue);
    };
    sock.addEventListener("close", onDown);
    sock.addEventListener("error", onDown);
  }

  function acquireSymbol(symbol: string): void {
    const linger = lingerTimers.get(symbol);
    if (linger !== undefined) {
      timers.clearTimeout(linger);
      lingerTimers.delete(symbol);
    }
    const prev = symbolCounts.get(symbol) ?? 0;
    symbolCounts.set(symbol, prev + 1);
    if (prev > 0) return;
    for (const v of WS_BOOK_VENUES) {
      conns[v].subscribed.add(symbol);
      safeSend(conns[v].socket, venueSubscribeFrame(v, symbol));
      ensureVenue(v);
    }
  }

  function releaseSymbol(symbol: string): void {
    const next = (symbolCounts.get(symbol) ?? 1) - 1;
    if (next > 0) {
      symbolCounts.set(symbol, next);
      return;
    }
    symbolCounts.delete(symbol);
    const handle = timers.setTimeout(() => {
      lingerTimers.delete(symbol);
      if ((symbolCounts.get(symbol) ?? 0) > 0) return;
      for (const v of WS_BOOK_VENUES) {
        conns[v].subscribed.delete(symbol);
        safeSend(conns[v].socket, venueUnsubscribeFrame(v, symbol));
        if (conns[v].subscribed.size === 0) closeVenue(v);
      }
      booksBySymbol.delete(symbol);
      const state = emitStates.get(symbol);
      if (state?.timer !== null && state?.timer !== undefined) timers.clearTimeout(state.timer);
      emitStates.delete(symbol);
    }, lingerMs);
    lingerTimers.set(symbol, handle);
  }

  return {
    subscribe(rawSymbol, venue, listener) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null || stopped) return () => {};
      const sub: Subscriber = { symbol, venue, listener };
      subscribers.add(sub);
      acquireSymbol(symbol);
      return () => {
        if (!subscribers.delete(sub)) return;
        releaseSymbol(symbol);
      };
    },
    snapshot(rawSymbol, venue) {
      const symbol = normalizeBookSymbol(rawSymbol);
      return symbol === null ? null : buildSnapshot(symbol, venue);
    },
    supportsWs: (venue) => venue === undefined || isWsVenue(venue),
    watcherCount: () => subscribers.size,
    stop() {
      stopped = true;
      subscribers.clear();
      symbolCounts.clear();
      for (const handle of lingerTimers.values()) timers.clearTimeout(handle);
      lingerTimers.clear();
      for (const state of emitStates.values()) {
        if (state.timer !== null) timers.clearTimeout(state.timer);
      }
      emitStates.clear();
      for (const v of WS_BOOK_VENUES) {
        conns[v].subscribed.clear();
        closeVenue(v);
      }
      booksBySymbol.clear();
    },
  };
}
