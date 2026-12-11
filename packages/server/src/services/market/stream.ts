/**
 * Server-Sent Events (SSE) endpoint helper for `GET /api/v1/stream`.
 * Broadcasts periodic market price updates (`event: market`) and liveness ticks
 * (`event: heartbeat`) from one shared polling loop while clients are connected.
 * Enforces bounded concurrency (`MAX_SSE_CLIENTS = 100`), clean AbortSignal and stream-cancel
 * teardown, and never synthesizes prices when upstream fails.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import { toDecimalString } from "@upb/core/decimal";
import { isAddress, type Mint, type TokenInfo, type UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { errorOf } from "../../http/respond";
import type { Ctx, Route, Schema } from "../../http/types";
import type { StreamHeartbeatEvent, StreamMarketEvent, StreamMarketPrice } from "./types";

export const MAX_SSE_CLIENTS = 100;
export const DEFAULT_BROADCAST_MS = 10_000;
export const DEFAULT_HEARTBEAT_MS = 15_000;
export const DEFAULT_MAX_LIFETIME_MS = 5 * 60_000;
export const STREAM_RETRY_MS = 3_000;
const MAX_QUERY_MINTS = 50;

const encoder = new TextEncoder();
const encodeSse = (event: string, data: unknown): Uint8Array =>
  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

export interface StreamQuery {
  mints: readonly Mint[] | null;
}

export const streamQuerySchema: Schema<StreamQuery> = {
  parse(input) {
    if (typeof input !== "object" || input === null) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const record = input as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "mints") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const rawMints = record["mints"];
    if (rawMints === undefined) return { ok: true, value: { mints: null } };
    if (typeof rawMints !== "string" || rawMints.trim() === "") {
      return { ok: false, issues: ["mints must be a comma-separated list of Solana addresses"] };
    }
    const parts = rawMints.split(",").map((part) => part.trim());
    if (parts.length > MAX_QUERY_MINTS) {
      return { ok: false, issues: [`at most ${MAX_QUERY_MINTS} mints allowed`] };
    }
    const unique: Mint[] = [];
    const seen = new Set<string>();
    for (const part of parts) {
      if (!isAddress(part)) return { ok: false, issues: ["mints contains an invalid address"] };
      if (!seen.has(part)) {
        seen.add(part);
        unique.push(part as Mint);
      }
    }
    return { ok: true, value: { mints: unique } };
  },
};

export async function loadCoingeckoMarketEvent(
  coingecko: Pick<CoinGecko, "shopPrices">,
  mints: readonly Mint[],
  clock: Clock,
): Promise<StreamMarketEvent> {
  if (mints.length === 0) {
    return { prices: [], observedAt: clock.now(), source: "coingecko", reason: null };
  }
  const emptyPrices = () => mints.map((m) => ({ mint: m, priceUsd: null, observedAt: null }));
  try {
    const map = await coingecko.shopPrices(mints);
    let newest: UnixMs | null = null;
    const prices: StreamMarketPrice[] = mints.map((m) => {
      const obs = map.get(m) ?? null;
      if (obs === null || obs.value.quote !== "usd") {
        return { mint: m, priceUsd: null, observedAt: null };
      }
      const priceUsd = Number(toDecimalString(obs.value.value, 18));
      if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
        return { mint: m, priceUsd: null, observedAt: null };
      }
      const at = obs.observedAt ?? obs.fetchedAt;
      if (newest === null || at > newest) newest = at;
      return { mint: m, priceUsd, observedAt: at };
    });
    if (newest === null) {
      return { prices, observedAt: null, source: null, reason: "prices_unavailable" };
    }
    return { prices, observedAt: newest, source: "coingecko", reason: null };
  } catch {
    return {
      prices: emptyPrices(),
      observedAt: null,
      source: null,
      reason: "upstream_unavailable",
    };
  }
}

export interface StreamHandlerDeps {
  coingecko: Pick<CoinGecko, "shopPrices">;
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
  closeAll(): void;
}

interface Client {
  mints: ReadonlySet<string> | null;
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

  function activeMints(): Mint[] {
    const wanted = new Set<Mint>(defaultMints);
    for (const client of clients) {
      if (client.mints !== null) for (const m of client.mints) wanted.add(m as Mint);
    }
    return [...wanted];
  }

  function stopLoopsIfIdle(): void {
    if (clients.size > 0) return;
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
    broadcasting = true;
    try {
      const event = await loadMarket(activeMints());
      for (const client of [...clients]) {
        client.send(encodeSse("market", filterEvent(event, client.mints)));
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
        const beat: StreamHeartbeatEvent = { ts: clock.now() };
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
        const client: Client = { mints: mintFilter, send, close: (r) => closeClient(r) };

        closeClient = (reason: string) => {
          if (closed) return;
          closed = true;
          clients.delete(client);
          if (lifetime !== null) timers.clearTimeout(lifetime);
          lifetime = null;
          ctx.signal.removeEventListener("abort", onAbort);
          ctx.req.signal.removeEventListener("abort", onAbort);
          stopLoopsIfIdle();
          log.info("http.stream_closed", { reason, ms: Math.max(0, clock.now() - openedAt) });
          try {
            controller.close();
          } catch {
            // Stream controller already closed.
          }
        };

        clients.add(client);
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
          send(encodeSse("market", filterEvent(event, mintFilter)));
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
    closeAll() {
      for (const client of [...clients]) client.close("shutdown");
      stopLoopsIfIdle();
    },
  };
}
