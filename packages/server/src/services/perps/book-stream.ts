/**
 * Server-Sent Events (SSE) live L2 orderbook stream (`GET /api/v1/perps/book/stream` and
 * `GET /api/v1/tokens/:mint/orderbook/stream`).
 * Streams real-time WebSocket updates from `PerpsOrderbookHub` (~250ms cadence) and falls back
 * seamlessly to fast REST snapshots (1.2s) for non-WS venues or while a venue socket connects.
 */
import type { Mint } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { errorOf } from "../../http/respond";
import type { Ctx } from "../../http/types";
import type { PerpsOrderbookHub } from "./book-hub";
import {
  type L2PerpsVenueId,
  normalizeBookSymbol,
  type PerpsOrderbookLoader,
  type PerpsOrderbookResponse,
} from "./orderbook";
import { L2_PERPS_VENUES } from "./types";

const NON_WS_L2_VENUES: readonly L2PerpsVenueId[] = L2_PERPS_VENUES.filter(
  (v) => v !== "pacifica" && v !== "hyperliquid",
);

export const MAX_BOOK_SSE_CLIENTS = 100;
export const BOOK_SSE_HEARTBEAT_MS = 15_000;
export const BOOK_SSE_MAX_LIFETIME_MS = 5 * 60_000;
export const BOOK_SSE_RETRY_MS = 2_000;
export const BOOK_SSE_FALLBACK_POLL_MS = 1_200;
export const BOOK_SSE_WS_GRACE_MS = 2_500;

const encoder = new TextEncoder();
const encodeSse = (event: string, data: unknown): Uint8Array =>
  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

export interface BookStreamDeps {
  readonly hub: PerpsOrderbookHub;
  readonly loader: PerpsOrderbookLoader;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly getAllowedVenues?: () => readonly L2PerpsVenueId[];
  readonly maxClients?: number;
  readonly heartbeatMs?: number;
  readonly maxLifetimeMs?: number;
  readonly fallbackPollMs?: number;
}

export interface BookStreamTarget {
  readonly symbol: string;
  readonly venue?: L2PerpsVenueId | undefined;
  readonly mint?: Mint | undefined;
}

export interface PerpsBookStreamService {
  stream(ctx: Pick<Ctx<unknown, unknown>, "req" | "signal">, target: BookStreamTarget): Response;
  clientCount(): number;
  closeAll(): void;
}

export function createPerpsBookStreamService(deps: BookStreamDeps): PerpsBookStreamService {
  const { hub, loader, clock, timers, log } = deps;
  const maxClients = deps.maxClients ?? MAX_BOOK_SSE_CLIENTS;
  const heartbeatMs = deps.heartbeatMs ?? BOOK_SSE_HEARTBEAT_MS;
  const maxLifetimeMs = deps.maxLifetimeMs ?? BOOK_SSE_MAX_LIFETIME_MS;
  const fallbackPollMs = deps.fallbackPollMs ?? BOOK_SSE_FALLBACK_POLL_MS;
  const activeClosers = new Set<(reason: string) => void>();

  function formatPayload(book: PerpsOrderbookResponse, mint?: Mint): Record<string, unknown> {
    return mint === undefined ? { ...book } : { ...book, mint };
  }

  function stream(
    ctx: Pick<Ctx<unknown, unknown>, "req" | "signal">,
    target: BookStreamTarget,
  ): Response {
    const symbol = normalizeBookSymbol(target.symbol);
    if (symbol === null) {
      return errorOf("bad_request", { reason: "invalid_symbol" });
    }
    if (activeClosers.size >= maxClients) {
      return errorOf("unavailable", { reason: "stream_limit_reached" });
    }

    let closeFn: ((reason: string) => void) | null = null;

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let lastWsAt = 0;
        let pollInFlight = false;
        const openedAt = clock.now();
        let unsub: (() => void) | null = null;
        let heartbeatTimer: TimerHandle | null = null;
        let fallbackTimer: TimerHandle | null = null;
        let lifetimeTimer: TimerHandle | null = null;
        const pollAbort = new AbortController();

        const send = (chunk: Uint8Array) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            close("enqueue_failed");
          }
        };

        const onAbort = () => close("client_aborted");

        const close = (reason: string) => {
          if (closed) return;
          closed = true;
          activeClosers.delete(close);
          pollAbort.abort();
          if (unsub !== null) {
            unsub();
            unsub = null;
          }
          if (heartbeatTimer !== null) timers.clearInterval(heartbeatTimer);
          if (fallbackTimer !== null) timers.clearInterval(fallbackTimer);
          if (lifetimeTimer !== null) timers.clearTimeout(lifetimeTimer);
          heartbeatTimer = null;
          fallbackTimer = null;
          lifetimeTimer = null;
          ctx.signal.removeEventListener("abort", onAbort);
          ctx.req.signal.removeEventListener("abort", onAbort);
          log.info("http.perps_book_stream_closed", {
            symbol,
            reason,
            ms: Math.max(0, clock.now() - openedAt),
          });
          try {
            controller.close();
          } catch {
            // Stream controller already closed.
          }
        };

        closeFn = close;
        activeClosers.add(close);

        if (ctx.signal.aborted || ctx.req.signal.aborted) {
          close("client_aborted");
          return;
        }
        ctx.signal.addEventListener("abort", onAbort, { once: true });
        ctx.req.signal.addEventListener("abort", onAbort, { once: true });

        send(encoder.encode(`retry: ${BOOK_SSE_RETRY_MS}\n\n`));

        const pushRest = () => {
          if (closed || pollInFlight) return;
          pollInFlight = true;
          void loader
            .load(symbol, target.venue, pollAbort.signal)
            .then((book) => {
              if (!closed) send(encodeSse("book", formatPayload(book, target.mint)));
            })
            .catch(() => {
              // Fail closed silently; next tick or WS frame retries.
            })
            .finally(() => {
              pollInFlight = false;
            });
        };

        let restSupplementsInFlight = false;
        const syncNonWsVenues = () => {
          if (
            closed ||
            target.venue !== undefined ||
            restSupplementsInFlight ||
            loader.loadRawVenues === undefined
          ) {
            return;
          }
          const allowed = deps.getAllowedVenues?.();
          const targets =
            allowed === undefined
              ? NON_WS_L2_VENUES
              : NON_WS_L2_VENUES.filter((v) => allowed.includes(v));
          if (targets.length === 0) return;
          restSupplementsInFlight = true;
          void loader
            .loadRawVenues(symbol, targets, pollAbort.signal)
            .then((entries) => {
              if (closed) return;
              const ts = clock.now();
              for (const entry of entries) {
                hub.updateVenueBook(symbol, entry.venue, entry.book, ts, {
                  latencyMs: entry.latencyMs ?? null,
                  stale: entry.stale === true,
                });
              }
            })
            .catch(() => {})
            .finally(() => {
              restSupplementsInFlight = false;
            });
        };

        const wsSupported = hub.supportsWs(target.venue);
        if (wsSupported) {
          unsub = hub.subscribe(symbol, target.venue, (book) => {
            lastWsAt = clock.now();
            send(encodeSse("book", formatPayload(book, target.mint)));
          });
        }

        const warm = wsSupported ? hub.snapshot(symbol, target.venue) : null;
        if (warm !== null) {
          lastWsAt = clock.now();
          send(encodeSse("book", formatPayload(warm, target.mint)));
          syncNonWsVenues();
        } else {
          pushRest();
          syncNonWsVenues();
        }

        fallbackTimer = timers.setInterval(() => {
          if (closed) return;
          const wsFresh =
            wsSupported && lastWsAt > 0 && clock.now() - lastWsAt < BOOK_SSE_WS_GRACE_MS;
          if (!wsFresh) pushRest();
          else syncNonWsVenues();
        }, fallbackPollMs);

        heartbeatTimer = timers.setInterval(() => {
          send(encodeSse("heartbeat", { ts: clock.now() }));
        }, heartbeatMs);

        lifetimeTimer = timers.setTimeout(() => close("max_lifetime"), maxLifetimeMs);
      },
      cancel() {
        closeFn?.("client_cancelled");
      },
    });

    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      },
    });
  }

  return {
    stream,
    clientCount: () => activeClosers.size,
    closeAll() {
      for (const close of [...activeClosers]) close("shutdown");
    },
  };
}
