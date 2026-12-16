/** Shared upstream WebSocket L2 orderbook hub for live multi-venue perps streaming. */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { ParsedL2Book } from "./adapters/omnichain-book";
import {
  BOOK_LINGER_MS,
  BOOK_MIN_EMIT_MS,
  BOOK_PING_MS,
  BOOK_STALE_MS,
  type BookSocketLike,
  collectFreshBooks,
  defaultCreateSocket,
  emptyVenueConn,
  HYPERLIQUID_WS_URL,
  PACIFICA_WS_URL,
  parseWsBookFrame,
  RECONNECT_BACKOFF_MS,
  safeClose,
  safeSend,
  type VenueBookEntry,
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
import { L2_PERPS_VENUES } from "./types";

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

export type VenueBookMeta = { readonly latencyMs?: number | null; readonly stale?: boolean };

export interface PerpsOrderbookHub {
  subscribe(symbol: string, venue: L2PerpsVenueId | undefined, listener: BookListener): () => void;
  snapshot(symbol: string, venue?: L2PerpsVenueId): PerpsOrderbookResponse | null;
  venueBook(
    symbol: string,
    venue: L2PerpsVenueId,
  ): { book: ParsedL2Book; observedAt: UnixMs } | null;
  updateVenueBook(
    symbol: string,
    venue: L2PerpsVenueId,
    book: ParsedL2Book,
    observedAt?: UnixMs,
    meta?: VenueBookMeta,
  ): void;
  supportsWs(venue?: L2PerpsVenueId): boolean;
  watcherCount(): number;
  stop(): void;
}

type Subscriber = {
  readonly symbol: string;
  readonly venue: L2PerpsVenueId | undefined;
  readonly listener: BookListener;
};
type EmitState = { lastEmitAt: number; timer: TimerHandle | null };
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
  const booksBySymbol = new Map<string, Map<L2PerpsVenueId, VenueBookEntry>>();
  const emitStates = new Map<string, EmitState>();
  const conns: Record<WsBookVenueId, VenueConn> = {
    pacifica: emptyVenueConn(),
    hyperliquid: emptyVenueConn(),
  };

  const getVenueEntry = (symbol: string, venue: L2PerpsVenueId): VenueBookEntry | null => {
    const entry = booksBySymbol.get(symbol)?.get(venue);
    return entry !== undefined && clock.now() - entry.observedAt <= staleMs ? entry : null;
  };
  const buildSnapshot = (symbol: string, venue?: L2PerpsVenueId): PerpsOrderbookResponse | null => {
    const targets: readonly L2PerpsVenueId[] = venue ? [venue] : L2_PERPS_VENUES;
    const { fresh, latestAt } = collectFreshBooks(
      booksBySymbol.get(symbol),
      targets,
      clock.now(),
      staleMs,
    );
    return fresh.length === 0 ? null : consolidateBooks(symbol, fresh, latestAt);
  };
  function flushEmit(symbol: string): void {
    const state = emitStates.get(symbol);
    if (state) {
      state.timer = null;
      state.lastEmitAt = clock.now();
    }
    const cache = new Map<string, PerpsOrderbookResponse | null>();
    for (const sub of [...subscribers]) {
      if (sub.symbol !== symbol) continue;
      const key = sub.venue ?? "all";
      const snap = cache.has(key) ? cache.get(key) : buildSnapshot(symbol, sub.venue);
      cache.set(key, snap ?? null);
      if (snap) sub.listener(snap);
    }
  }
  function scheduleEmit(symbol: string): void {
    const now = clock.now();
    const state = emitStates.get(symbol) ?? { lastEmitAt: 0, timer: null };
    emitStates.set(symbol, state);
    const elapsed = now - state.lastEmitAt;
    if (elapsed >= minEmitMs && state.timer === null) {
      flushEmit(symbol);
    } else if (state.timer === null) {
      state.timer = timers.setTimeout(() => flushEmit(symbol), Math.max(1, minEmitMs - elapsed));
    }
  }

  function closeVenue(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (conn.reconnectTimer) timers.clearTimeout(conn.reconnectTimer);
    if (conn.pingTimer) timers.clearInterval(conn.pingTimer);
    conn.reconnectTimer = conn.pingTimer = null;
    safeClose(conn.socket);
    conn.socket = null;
  }
  function scheduleReconnect(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (stopped || conn.reconnectTimer || conn.subscribed.size === 0) return;
    const delay =
      RECONNECT_BACKOFF_MS[Math.min(conn.attempts, RECONNECT_BACKOFF_MS.length - 1)] ?? 30_000;
    conn.attempts += 1;
    log.info("upstream.perps_book_ws_reconnect", { venue, delayMs: delay });
    const fire = () => {
      conn.reconnectTimer = null;
      ensureVenue(venue);
    };
    conn.reconnectTimer = timers.setTimeout(fire, delay);
  }
  function setBook(
    symbol: string,
    venue: L2PerpsVenueId,
    book: ParsedL2Book,
    ts: UnixMs,
    meta?: VenueBookMeta,
  ): void {
    const perVenue = booksBySymbol.get(symbol) ?? new Map<L2PerpsVenueId, VenueBookEntry>();
    booksBySymbol.set(symbol, perVenue);
    perVenue.set(venue, {
      book,
      observedAt: ts,
      latencyMs: meta?.latencyMs ?? null,
      stale: meta?.stale === true,
    });
    scheduleEmit(symbol);
  }

  function ensureVenue(venue: WsBookVenueId): void {
    const conn = conns[venue];
    if (
      stopped ||
      conn.socket !== null ||
      conn.reconnectTimer !== null ||
      conn.subscribed.size === 0
    )
      return;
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
      conn.pingTimer = timers.setInterval(
        () => conn.socket === sock && safeSend(sock, PING_FRAME),
        BOOK_PING_MS,
      );
    });
    sock.addEventListener("message", (event) => {
      if (conn.socket !== sock) return;
      const frame = parseWsBookFrame(venue, event.data);
      if (frame !== null) setBook(frame.symbol, venue, frame.book, clock.now());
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
    if (next > 0) return void symbolCounts.set(symbol, next);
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
      const st = emitStates.get(symbol);
      if (st?.timer) timers.clearTimeout(st.timer);
      emitStates.delete(symbol);
    }, lingerMs);
    lingerTimers.set(symbol, handle);
  }

  function stop() {
    stopped = true;
    subscribers.clear();
    symbolCounts.clear();
    for (const h of lingerTimers.values()) timers.clearTimeout(h);
    for (const s of emitStates.values()) if (s.timer !== null) timers.clearTimeout(s.timer);
    lingerTimers.clear();
    emitStates.clear();
    for (const v of WS_BOOK_VENUES) {
      conns[v].subscribed.clear();
      closeVenue(v);
    }
    booksBySymbol.clear();
  }

  return {
    subscribe(rawSymbol, venue, listener) {
      const symbol = normalizeBookSymbol(rawSymbol);
      if (symbol === null || stopped) return () => {};
      const sub: Subscriber = { symbol, venue, listener };
      subscribers.add(sub);
      acquireSymbol(symbol);
      return () => void (subscribers.delete(sub) && releaseSymbol(symbol));
    },
    snapshot: (raw, venue) => {
      const sym = normalizeBookSymbol(raw);
      return sym === null ? null : buildSnapshot(sym, venue);
    },
    venueBook: (raw, venue) => {
      const sym = normalizeBookSymbol(raw);
      return sym === null ? null : getVenueEntry(sym, venue);
    },
    updateVenueBook(raw, venue, book, observedAt, meta) {
      const sym = normalizeBookSymbol(raw);
      if (sym !== null && !stopped) setBook(sym, venue, book, observedAt ?? clock.now(), meta);
    },
    supportsWs: (venue) => venue === undefined || isWsVenue(venue),
    watcherCount: () => subscribers.size,
    stop,
  };
}
