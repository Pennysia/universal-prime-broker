/**
 * Pure WebSocket frame builders and parsers for live L2 orderbook venues
 * (Pacifica & Hyperliquid). Zero side effects; malformed frames fail closed to `null`.
 */
import {
  type ParsedL2Book,
  parseHyperliquidBook,
  parsePacificaBook,
} from "./adapters/omnichain-book";
import { normalizeBookSymbol } from "./orderbook";

export const PACIFICA_WS_URL = "wss://ws.pacifica.fi/ws";
export const HYPERLIQUID_WS_URL = "wss://api.hyperliquid.xyz/ws";
export const BOOK_MIN_EMIT_MS = 250;
export const BOOK_STALE_MS = 15_000;
export const BOOK_LINGER_MS = 60_000;
export const BOOK_PING_MS = 25_000;

export const RECONNECT_BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000] as const;
export const WS_OPEN = 1;

export type WsBookVenueId = "pacifica" | "hyperliquid";
export const WS_BOOK_VENUES: readonly WsBookVenueId[] = ["pacifica", "hyperliquid"];

export interface BookSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "close" | "error", fn: () => void): void;
  addEventListener(type: "message", fn: (event: { data: unknown }) => void): void;
}

export function defaultCreateSocket(url: string): BookSocketLike {
  return new globalThis.WebSocket(url) as unknown as BookSocketLike;
}

export function safeSend(socket: BookSocketLike | null, payload: string): void {
  if (socket === null || socket.readyState !== WS_OPEN) return;
  try {
    socket.send(payload);
  } catch {
    // Reconnect/close handler recovers.
  }
}

export interface VenueConn {
  socket: BookSocketLike | null;
  reconnectTimer: import("@upb/core/model/runtime").TimerHandle | null;
  pingTimer: import("@upb/core/model/runtime").TimerHandle | null;
  attempts: number;
  subscribed: Set<string>;
}

export function emptyVenueConn(): VenueConn {
  return {
    socket: null,
    reconnectTimer: null,
    pingTimer: null,
    attempts: 0,
    subscribed: new Set(),
  };
}

export function safeClose(socket: BookSocketLike | null): void {
  if (socket === null) return;
  try {
    socket.close();
  } catch {
    // Ignore close errors.
  }
}

export function venueSubscribeFrame(venue: WsBookVenueId, symbol: string): string {
  if (venue === "pacifica") {
    return JSON.stringify({
      method: "subscribe",
      params: { source: "book", symbol, agg_level: 1 },
    });
  }
  return JSON.stringify({ method: "subscribe", subscription: { type: "l2Book", coin: symbol } });
}

export function venueUnsubscribeFrame(venue: WsBookVenueId, symbol: string): string {
  if (venue === "pacifica") {
    return JSON.stringify({
      method: "unsubscribe",
      params: { source: "book", symbol, agg_level: 1 },
    });
  }
  return JSON.stringify({ method: "unsubscribe", subscription: { type: "l2Book", coin: symbol } });
}

export function parseWsBookFrame(
  venue: WsBookVenueId,
  raw: unknown,
): { symbol: string; book: ParsedL2Book } | null {
  if (typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const msg = parsed as Record<string, unknown>;
  if (venue === "pacifica") {
    if (msg["channel"] !== "book") return null;
    const data = msg["data"];
    if (typeof data !== "object" || data === null) return null;
    const sym = normalizeBookSymbol(String((data as Record<string, unknown>)["s"] ?? ""));
    const book = parsePacificaBook(msg);
    return sym !== null && book !== null ? { symbol: sym, book } : null;
  }
  if (msg["channel"] !== "l2Book") return null;
  const data = msg["data"];
  if (typeof data !== "object" || data === null) return null;
  const sym = normalizeBookSymbol(String((data as Record<string, unknown>)["coin"] ?? ""));
  const book = parseHyperliquidBook(data);
  return sym !== null && book !== null ? { symbol: sym, book } : null;
}

export interface VenueBookEntry {
  book: ParsedL2Book;
  observedAt: import("@upb/core/model/amount").UnixMs;
  latencyMs?: number | null;
  stale?: boolean;
}

export function collectFreshBooks<V extends string>(
  perVenue: ReadonlyMap<V, VenueBookEntry> | undefined,
  targets: readonly V[],
  now: number,
  staleMs: number,
): {
  fresh: { venue: V; book: ParsedL2Book; latencyMs?: number | null; stale?: boolean }[];
  latestAt: import("@upb/core/model/amount").UnixMs;
} {
  const fresh: { venue: V; book: ParsedL2Book; latencyMs?: number | null; stale?: boolean }[] = [];
  let latestAt = 0 as import("@upb/core/model/amount").UnixMs;
  if (perVenue === undefined || perVenue.size === 0) return { fresh, latestAt };
  for (const v of targets) {
    const entry = perVenue.get(v);
    if (entry === undefined || now - entry.observedAt > staleMs) continue;
    fresh.push({
      venue: v,
      book: entry.book,
      latencyMs: entry.latencyMs ?? null,
      stale: entry.stale === true,
    });
    if (entry.observedAt > latestAt) latestAt = entry.observedAt;
  }
  return { fresh, latestAt };
}
