/**
 * Server-Sent Events (SSE) endpoint for `GET /api/v1/new-tokens/stream` (`access: "public"`).
 * Powered by CoinGecko Pro WebSocket `G4` (`OnchainNewToken`: `launchpad_new`,
 * `launchpad_graduated`, `dex_new`) with 1 upstream subscription multiplexed to N SSE clients,
 * falling back cleanly to periodic `NewTokenFeed` diffs (`cg.solanaNewPools`) on Demo/Keyless
 * or WS disconnect. Bounded memory-only ring buffer (<= 50 items, <= 24 h); strict fail-closed gates.
 */
import type { CgWebSocketClient } from "@upb/coingecko/ws";
import type { CgWsNewTokenEvent } from "@upb/coingecko/ws-parse";
import type { Mint } from "@upb/core/model/amount";
import type { Clock, Logger, TimerHandle, Timers } from "@upb/core/model/runtime";
import { errorOf } from "../../http/respond";
import type { Ctx, Route } from "../../http/types";
import type { LaunchpadToken, NewTokenFeed } from "./feed";
import type { TokenGateThresholds } from "./gates";
import {
  createStreamRingBuffer,
  g4EventToLaunchpadToken,
  type LaunchpadStreamItem,
  type LaunchpadStreamTransport,
  MAX_RING_EVENTS,
} from "./stream-g4";

export const NEW_TOKENS_STREAM_PATH = "/api/v1/new-tokens/stream";
export const MAX_LAUNCHPAD_SSE_CLIENTS = 100;
export const LAUNCHPAD_POLL_MS = 15_000;
export const LAUNCHPAD_HEARTBEAT_MS = 15_000;
export const LAUNCHPAD_MAX_LIFETIME_MS = 5 * 60_000;
export const LAUNCHPAD_RETRY_MS = 3_000;
const MAX_SEEN_KEYS = 500;

export interface LaunchpadStreamDeps {
  readonly feed: NewTokenFeed;
  readonly ws?: CgWebSocketClient;
  readonly clock: Clock;
  readonly timers: Timers;
  readonly log: Logger;
  readonly thresholds?: Partial<TokenGateThresholds>;
  readonly maxClients?: number;
  readonly pollMs?: number;
  readonly heartbeatMs?: number;
  readonly maxLifetimeMs?: number;
}

export interface LaunchpadStreamHandler {
  readonly route: Route<unknown, unknown, Response>;
  handler(ctx: Ctx<unknown, unknown>): Promise<Response>;
  clientCount(): number;
  transport(): LaunchpadStreamTransport;
  recent(): readonly LaunchpadStreamItem[];
  findByMint(mint: Mint): LaunchpadToken | null;
  closeAll(): void;
}

const encoder = new TextEncoder();
const encodeSse = (event: string, data: unknown): Uint8Array =>
  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

interface SseClient {
  send(chunk: Uint8Array): void;
  close(reason: string): void;
}

export function createLaunchpadStreamHandler(deps: LaunchpadStreamDeps): LaunchpadStreamHandler {
  const { feed, ws, clock, timers, log } = deps;
  const maxClients = deps.maxClients ?? MAX_LAUNCHPAD_SSE_CLIENTS;
  const pollMs = deps.pollMs ?? LAUNCHPAD_POLL_MS;
  const heartbeatMs = deps.heartbeatMs ?? LAUNCHPAD_HEARTBEAT_MS;
  const maxLifetimeMs = deps.maxLifetimeMs ?? LAUNCHPAD_MAX_LIFETIME_MS;

  const clients = new Set<SseClient>();
  const ring = createStreamRingBuffer(MAX_RING_EVENTS);
  const seenPollMints = new Set<string>();
  let unsubG4: (() => void) | null = null;
  let pollTimer: TimerHandle | null = null;
  let heartbeatTimer: TimerHandle | null = null;
  let polling = false;
  let seededPoll = false;

  const isWsOpen = (): boolean =>
    ws !== undefined && ws.state().status === "open" && unsubG4 !== null;
  const currentTransport = (): LaunchpadStreamTransport => (isWsOpen() ? "ws" : "polling");

  const pushAndBroadcast = (
    item: LaunchpadStreamItem,
    transport: LaunchpadStreamTransport,
  ): void => {
    const now = clock.now();
    ring.push(item, now);
    const bytes = encodeSse("graduation", { transport, item, observedAt: now });
    for (const client of [...clients]) client.send(bytes);
  };

  const rememberPollKey = (key: string): void => {
    seenPollMints.add(key);
    if (seenPollMints.size > MAX_SEEN_KEYS) {
      const oldest = seenPollMints.values().next().value;
      if (oldest !== undefined) seenPollMints.delete(oldest);
    }
  };

  const handleG4 = (ev: CgWsNewTokenEvent): void => {
    const token = g4EventToLaunchpadToken(ev, clock.now(), deps.thresholds);
    if (token === null) return;
    rememberPollKey(`${token.mint}:${token.poolAddress}`);
    pushAndBroadcast(
      {
        id: `${ev.eventType}:${token.mint}:${ev.ts}`,
        eventType: ev.eventType,
        token,
        launchpadPoolAddress: ev.launchpadPoolAddress,
        ts: ev.ts,
      },
      "ws",
    );
  };

  const ensureWsSub = (): void => {
    if (ws === undefined || clients.size === 0) return;
    const st = ws.state().status;
    if (st === "idle" || st === "stopped") ws.start();
    if (ws.state().status === "disabled") return;
    if (unsubG4 === null) unsubG4 = ws.subscribeNewTokens("solana", handleG4);
  };

  const pollDiffNow = async (): Promise<void> => {
    if (polling || clients.size === 0) return;
    ensureWsSub();
    if (isWsOpen()) return;
    polling = true;
    try {
      const res = await feed.list(new AbortController().signal);
      if (!res.ok) return;
      if (!seededPoll) {
        for (const t of res.value) rememberPollKey(`${t.mint}:${t.poolAddress}`);
        seededPoll = true;
        return;
      }
      for (const token of res.value) {
        const key = `${token.mint}:${token.poolAddress}`;
        if (seenPollMints.has(key)) continue;
        rememberPollKey(key);
        pushAndBroadcast(
          {
            id: `pool_discovered:${key}`,
            eventType: "pool_discovered",
            token,
            launchpadPoolAddress: null,
            ts: token.createdAt ?? token.observedAt,
          },
          "polling",
        );
      }
    } finally {
      polling = false;
    }
  };

  const stopIfIdle = (): void => {
    if (clients.size > 0) return;
    if (unsubG4 !== null) {
      unsubG4();
      unsubG4 = null;
    }
    if (pollTimer !== null) {
      timers.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer !== null) {
      timers.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const ensureLoops = (): void => {
    ensureWsSub();
    if (pollTimer === null) pollTimer = timers.setInterval(() => void pollDiffNow(), pollMs);
    if (heartbeatTimer === null) {
      heartbeatTimer = timers.setInterval(() => {
        const bytes = encodeSse("heartbeat", { ts: clock.now(), transport: currentTransport() });
        for (const client of [...clients]) client.send(bytes);
      }, heartbeatMs);
    }
  };

  async function handler(ctx: Ctx<unknown, unknown>): Promise<Response> {
    if (clients.size >= maxClients) return errorOf("unavailable", { reason: "stream_capacity" });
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
        const client: SseClient = { send, close: (r) => closeClient(r) };

        closeClient = (reason: string) => {
          if (closed) return;
          closed = true;
          clients.delete(client);
          if (lifetime !== null) timers.clearTimeout(lifetime);
          lifetime = null;
          ctx.signal.removeEventListener("abort", onAbort);
          ctx.req.signal.removeEventListener("abort", onAbort);
          stopIfIdle();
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

        send(encoder.encode(`retry: ${LAUNCHPAD_RETRY_MS}\n\n`));
        const now = clock.now();
        send(
          encodeSse("snapshot", {
            transport: currentTransport(),
            items: ring.recent(now),
            observedAt: now,
          }),
        );
        if (!isWsOpen() && !seededPoll) void pollDiffNow();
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
      path: NEW_TOKENS_STREAM_PATH,
      access: "public",
      limit: { perClient: { perMinute: 30, burst: 10 } },
      cache: "no-store",
      deadlineMs: 5_000,
      handler,
    },
    handler,
    clientCount: () => clients.size,
    transport: currentTransport,
    recent: () => ring.recent(clock.now()),
    findByMint: (targetMint) => ring.findByMint(targetMint, clock.now()),
    closeAll() {
      for (const client of [...clients]) client.close("shutdown");
      stopIfIdle();
    },
  };
}
