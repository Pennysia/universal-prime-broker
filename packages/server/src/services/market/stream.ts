/**
 * Server-Sent Events (SSE) endpoint helper for `GET /api/v1/stream`.
 * Multiplexes CoinGecko Pro WebSocket `G1` (`OnchainSimpleTokenPrice`) ticks when Pro/Analyst
 * WS is open (1 upstream sub to N SSE clients) and falls back cleanly to shared `shopPrices`
 * REST polling on Demo/Keyless or WS disconnect. Never exposes API keys or synthesizes prices.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CoinGecko } from "@upb/coingecko/types";
import type { CgWebSocketClient } from "@upb/coingecko/ws";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { errorOf } from "../../http/respond";
import type { Ctx, Route } from "../../http/types";
import {
  createMarketWsBridge,
  loadCoingeckoMarketEvent,
  type MarketStreamTransport,
  type StreamQuery,
  streamQuerySchema,
} from "./stream-ws";
import type { StreamHeartbeatEvent, StreamMarketEvent } from "./types";

export const MAX_SSE_CLIENTS = 100;
export const DEFAULT_BROADCAST_MS = 10_000;
export const DEFAULT_HEARTBEAT_MS = 15_000;
export const DEFAULT_MAX_LIFETIME_MS = 5 * 60_000;
export const STREAM_RETRY_MS = 3_000;

const encoder = new TextEncoder();
const encodeSse = (event: string, data: unknown): Uint8Array =>
  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

export interface StreamHandlerDeps {
  coingecko: Pick<CoinGecko, "shopPrices"> & Partial<Pick<CoinGeckoExtras, "ws">>;
  ws?: CgWebSocketClient;
  clock: Clock;
  timers: Timers;
  log: Logger;
  tokens?: readonly TokenInfo[];
  loadMarket?: (mints: readonly Mint[]) => Promise<StreamMarketEvent>;
  maxClients?: number;
  broadcastMs?: number;
  heartbeatMs?: number;
  maxLifetimeMs?: number;
}

export interface StreamHandler {
  route: Route<StreamQuery, unknown, Response>;
  handler(ctx: Ctx<StreamQuery, unknown>): Promise<Response>;
  clientCount(): number;
  transport(): MarketStreamTransport;
  wsSubscriptionCount(): number;
  closeAll(): void;
}

interface Client {
  mints: ReadonlySet<string> | null;
  mintList: readonly Mint[] | null;
  send(chunk: Uint8Array): void;
  close(reason: string): void;
}

function filterEvent(
  event: StreamMarketEvent,
  mints: ReadonlySet<string> | null,
): StreamMarketEvent {
  return mints === null
    ? event
    : { ...event, prices: event.prices.filter((p) => mints.has(p.mint)) };
}

export function createStreamHandler(deps: StreamHandlerDeps): StreamHandler {
  const { coingecko, clock, timers, log } = deps;
  const defaultMints = (deps.tokens ?? REVIEWED_TOKENS).map((t) => t.mint);
  const maxClients = deps.maxClients ?? MAX_SSE_CLIENTS;
  const broadcastMs = deps.broadcastMs ?? DEFAULT_BROADCAST_MS;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const maxLifetimeMs = deps.maxLifetimeMs ?? DEFAULT_MAX_LIFETIME_MS;
  const loadMarket =
    deps.loadMarket ??
    ((mints: readonly Mint[]) => loadCoingeckoMarketEvent(coingecko, mints, clock));

  const clients = new Set<Client>();
  let broadcastTimer: TimerHandle | null = null;
  let heartbeatTimer: TimerHandle | null = null;
  let broadcasting = false;

  const wsBridge = createMarketWsBridge({
    ws: deps.ws ?? coingecko.ws,
    clock,
    onMintTick(tickMint, observedAt) {
      if (clients.size === 0) return;
      for (const client of [...clients]) {
        if (client.mints !== null && !client.mints.has(tickMint)) continue;
        const targets = client.mintList ?? defaultMints;
        const event = wsBridge.snapshotFor(targets, observedAt);
        client.send(encodeSse("market", { ...event, transport: "ws" }));
      }
    },
  });

  function activeMints(): Mint[] {
    const wanted = new Set<Mint>();
    for (const client of clients) {
      const list = client.mintList ?? defaultMints;
      for (const m of list) wanted.add(m);
    }
    return [...wanted];
  }

  function syncUpstreamSubs(): void {
    if (clients.size === 0) wsBridge.clear();
    else wsBridge.sync(activeMints());
  }

  function stopLoopsIfIdle(): void {
    if (clients.size > 0) return;
    wsBridge.clear();
    if (broadcastTimer !== null) {
      timers.clearInterval(broadcastTimer);
      broadcastTimer = null;
    }
    if (heartbeatTimer !== null) {
      timers.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  async function broadcastNow(): Promise<void> {
    if (broadcasting || clients.size === 0) return;
    syncUpstreamSubs();
    if (wsBridge.isLive()) return;
    broadcasting = true;
    try {
      const event = await loadMarket(activeMints());
      wsBridge.seedFromRest(event);
      for (const client of [...clients]) {
        client.send(
          encodeSse("market", { ...filterEvent(event, client.mints), transport: "polling" }),
        );
      }
    } finally {
      broadcasting = false;
    }
  }

  function ensureLoops(): void {
    if (broadcastTimer === null) {
      broadcastTimer = timers.setInterval(() => void broadcastNow(), broadcastMs);
    }
    if (heartbeatTimer === null) {
      heartbeatTimer = timers.setInterval(() => {
        const beat: StreamHeartbeatEvent & { transport: MarketStreamTransport } = {
          ts: clock.now(),
          transport: wsBridge.isLive() ? "ws" : "polling",
        };
        const bytes = encodeSse("heartbeat", beat);
        for (const client of [...clients]) client.send(bytes);
      }, heartbeatMs);
    }
  }

  async function handler(ctx: Ctx<StreamQuery, unknown>): Promise<Response> {
    if (clients.size >= maxClients) {
      return errorOf("unavailable", { reason: "stream_capacity" });
    }
    const requestedMints = ctx.query?.mints ?? null;
    const mintFilter = requestedMints === null ? null : new Set<string>(requestedMints);
    const openedAt = clock.now();

    let closed = false;
    let closeClient: (reason: string) => void = () => undefined;

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let lifetime: TimerHandle | null = null;
        const onAbort = () => closeClient("client_aborted");
        const send = (chunk: Uint8Array) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            closeClient("write_failed");
          }
        };
        const client: Client = {
          mints: mintFilter,
          mintList: requestedMints,
          send,
          close: (r) => closeClient(r),
        };

        closeClient = (reason: string) => {
          if (closed) return;
          closed = true;
          clients.delete(client);
          if (lifetime !== null) timers.clearTimeout(lifetime);
          lifetime = null;
          ctx.signal.removeEventListener("abort", onAbort);
          ctx.req.signal.removeEventListener("abort", onAbort);
          syncUpstreamSubs();
          stopLoopsIfIdle();
          log.info("http.stream_closed", { reason, ms: Math.max(0, clock.now() - openedAt) });
          try {
            controller.close();
          } catch {
            // Stream controller already closed.
          }
        };

        clients.add(client);
        syncUpstreamSubs();
        ensureLoops();
        if (ctx.signal.aborted || ctx.req.signal.aborted) {
          closeClient("client_aborted");
          return;
        }
        ctx.signal.addEventListener("abort", onAbort, { once: true });
        ctx.req.signal.addEventListener("abort", onAbort, { once: true });
        lifetime = timers.setTimeout(() => closeClient("max_lifetime"), maxLifetimeMs);

        send(encoder.encode(`retry: ${STREAM_RETRY_MS}\n\n`));
        void loadMarket(requestedMints ?? defaultMints).then((event) => {
          wsBridge.seedFromRest(event);
          const transport: MarketStreamTransport = wsBridge.isLive() ? "ws" : "polling";
          send(encodeSse("market", { ...filterEvent(event, mintFilter), transport }));
        });
      },
      cancel() {
        closeClient("client_cancelled");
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
    route: {
      method: "GET",
      path: "/api/v1/stream",
      access: "public",
      limit: { perClient: { perMinute: 30, burst: 10 } },
      query: streamQuerySchema,
      cache: "no-store",
      deadlineMs: 5_000,
      handler,
    },
    handler,
    clientCount: () => clients.size,
    transport: () => (wsBridge.isLive() ? "ws" : "polling"),
    wsSubscriptionCount: () => wsBridge.subscriptionCount(),
    closeAll() {
      for (const client of [...clients]) client.close("shutdown");
      stopLoopsIfIdle();
    },
  };
}
