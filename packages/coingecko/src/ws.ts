/**
 * CoinGecko Pro WebSocket streaming client (server-side only, Node 22 native `WebSocket`).
 * Connects to `wss://stream.coingecko.com/v1` with `x-cg-pro-api-key` header (never query string).
 * Supports `G1`, `G2`, `G4`, `C1` with ref-counted subscribe/unsubscribe, 10 s ping / 20 s pong
 * watchdog, exponential backoff reconnect, and fail-closed disabled state on keyless/demo.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock, Logger, Secret, TimerHandle, Timers } from "@upb/core/model/runtime";
import type { PlanState } from "./types";
import {
  type CgWsChannel,
  type CgWsEvent,
  type CgWsNewTokenEvent,
  type CgWsSimplePriceEvent,
  type CgWsTokenPriceEvent,
  type CgWsTradeEvent,
  parseWsFrame,
} from "./ws-parse";
import { createWsSubs } from "./ws-subs";

export const CG_WS_URL = "wss://stream.coingecko.com/v1";
export const WS_PING_INTERVAL_MS = 10_000;
export const WS_PONG_TIMEOUT_MS = 20_000;
export const WS_RECONNECT_BASE_MS = 1_000;
export const WS_RECONNECT_MAX_MS = 60_000;
const WS_OPEN = 1;

export interface WsSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(type: "close", listener: (ev: { code?: number; reason?: string }) => void): void;
  addEventListener(type: "error", listener: () => void): void;
  addEventListener(type: "message", listener: (ev: { data: unknown }) => void): void;
}

export type WsFactory = (
  url: string,
  init: { headers: Readonly<Record<string, string>> },
) => WsSocketLike;

export type CgWsStatus = "disabled" | "idle" | "connecting" | "open" | "reconnecting" | "stopped";

export interface CgWsSnapshot {
  readonly status: CgWsStatus;
  readonly reason: "plan_requires_pro" | "browser_unsupported" | null;
  readonly reconnectAttempts: number;
  readonly activeSubscriptions: Readonly<Record<CgWsChannel, number>>;
  readonly lastMessageAt: UnixMs | null;
}

export interface CgWebSocketOptions {
  key: Secret | null;
  plan(): PlanState;
  clock: Clock;
  timers: Timers;
  log: Logger;
  createSocket?: WsFactory;
  url?: string;
}

export interface CgWebSocketClient {
  start(): void;
  stop(): void;
  state(): CgWsSnapshot;
  subscribe(channel: CgWsChannel, key: string, listener: (event: CgWsEvent) => void): () => void;
  subscribeTokenPrice(
    networkAndMint: string,
    listener: (event: CgWsTokenPriceEvent) => void,
  ): () => void;
  subscribePoolTrades(
    networkAndPool: string,
    listener: (event: CgWsTradeEvent) => void,
  ): () => void;
  subscribeNewTokens(
    networkOrFilter: string,
    listener: (event: CgWsNewTokenEvent) => void,
  ): () => void;
  subscribeSimplePrice(coinId: string, listener: (event: CgWsSimplePriceEvent) => void): () => void;
}

type NativeWsCtor = new (
  url: string,
  init: { headers: Readonly<Record<string, string>> },
) => WsSocketLike;

const defaultWsFactory: WsFactory = (url, init) => {
  const Ctor = (globalThis as { WebSocket?: NativeWsCtor }).WebSocket;
  if (typeof Ctor !== "function") throw new Error("coingecko ws: global WebSocket unavailable");
  return new Ctor(url, { headers: init.headers });
};

const isBrowserEnv = () => typeof (globalThis as { window?: unknown }).window !== "undefined";

export function createCgWebSocket(options: CgWebSocketOptions): CgWebSocketClient {
  const { clock, timers, log } = options;
  const wsUrl = options.url ?? CG_WS_URL;
  const makeSocket = options.createSocket ?? defaultWsFactory;
  const subs = createWsSubs();

  let status: CgWsStatus = "idle";
  let disabledReason: "plan_requires_pro" | "browser_unsupported" | null = null;
  let started = false;
  let socket: WsSocketLike | null = null;
  let pingTimer: TimerHandle | null = null;
  let pongTimer: TimerHandle | null = null;
  let reconnectTimer: TimerHandle | null = null;
  let reconnectAttempts = 0;
  let lastMessageAt: UnixMs | null = null;

  const isProEligible = (): boolean => {
    if (isBrowserEnv()) {
      disabledReason = "browser_unsupported";
      return false;
    }
    const p = options.plan();
    if (options.key === null || p.state !== "resolved" || p.profile.id !== "analyst") {
      disabledReason = "plan_requires_pro";
      return false;
    }
    disabledReason = null;
    return true;
  };

  const clearHeartbeat = () => {
    if (pingTimer !== null) timers.clearInterval(pingTimer);
    if (pongTimer !== null) timers.clearTimeout(pongTimer);
    pingTimer = null;
    pongTimer = null;
  };

  const sendRaw = (frame: string): boolean => {
    if (socket === null || socket.readyState !== WS_OPEN) return false;
    socket.send(frame);
    return true;
  };

  const scheduleReconnect = () => {
    if (!started || reconnectTimer !== null) return;
    const delay = Math.min(WS_RECONNECT_BASE_MS * 2 ** reconnectAttempts, WS_RECONNECT_MAX_MS);
    reconnectAttempts += 1;
    status = "reconnecting";
    log.warn("upstream.call", {
      host: "stream.coingecko.com",
      endpoint: "CG ws",
      ms: delay,
      outcome: "reconnecting",
    });
    reconnectTimer = timers.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const armHeartbeat = (active: WsSocketLike) => {
    clearHeartbeat();
    pingTimer = timers.setInterval(() => {
      if (socket !== active || active.readyState !== WS_OPEN) return;
      active.send(JSON.stringify({ type: "ping" }));
      if (pongTimer === null) {
        pongTimer = timers.setTimeout(() => {
          pongTimer = null;
          if (socket !== active) return;
          log.warn("upstream.call", {
            host: "stream.coingecko.com",
            endpoint: "CG ws",
            outcome: "pong_timeout",
          });
          active.close(4000, "pong_timeout");
        }, WS_PONG_TIMEOUT_MS);
      }
    }, WS_PING_INTERVAL_MS);
  };

  const connect = () => {
    if (!started || socket !== null) return;
    if (!isProEligible() || options.key === null) {
      status = "disabled";
      return;
    }
    status = "connecting";
    let ws: WsSocketLike;
    try {
      ws = makeSocket(wsUrl, { headers: { "x-cg-pro-api-key": options.key.reveal() } });
    } catch {
      scheduleReconnect();
      return;
    }
    socket = ws;

    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      status = "open";
      reconnectAttempts = 0;
      log.info("upstream.call", {
        host: "stream.coingecko.com",
        endpoint: "CG ws",
        outcome: "open",
      });
      subs.replay(sendRaw);
      armHeartbeat(ws);
    });

    ws.addEventListener("message", (ev) => {
      if (socket !== ws) return;
      lastMessageAt = clock.now();
      if (pongTimer !== null) {
        timers.clearTimeout(pongTimer);
        pongTimer = null;
      }
      const frame = parseWsFrame(ev.data);
      if (frame.kind === "ping") sendRaw(JSON.stringify({ type: "pong" }));
      else if (frame.kind === "confirm" && frame.channel !== null) {
        subs.onConfirm(frame.channel, sendRaw);
      } else if (frame.kind === "event") subs.dispatch(frame.event);
    });

    ws.addEventListener("error", () => {
      if (socket === ws) {
        log.warn("upstream.call", {
          host: "stream.coingecko.com",
          endpoint: "CG ws",
          outcome: "error",
        });
      }
    });

    ws.addEventListener("close", (ev) => {
      if (socket !== ws) return;
      socket = null;
      subs.reset();
      clearHeartbeat();
      log.info("upstream.call", {
        host: "stream.coingecko.com",
        endpoint: "CG ws",
        status: ev.code ?? null,
        outcome: "closed",
      });
      if (started) scheduleReconnect();
    });
  };

  const subscribe: CgWebSocketClient["subscribe"] = (channel, key, listener) =>
    subs.add(channel, key, listener, sendRaw);

  return {
    start() {
      if (started) return;
      if (!isProEligible()) {
        status = "disabled";
        return;
      }
      started = true;
      connect();
    },
    stop() {
      started = false;
      if (reconnectTimer !== null) timers.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      clearHeartbeat();
      subs.reset();
      const active = socket;
      socket = null;
      if (active !== null) active.close(1000, "stopped");
      status = disabledReason !== null ? "disabled" : "stopped";
    },
    state() {
      if (!started && status === "idle" && !isProEligible()) status = "disabled";
      return {
        status,
        reason: status === "disabled" ? disabledReason : null,
        reconnectAttempts,
        activeSubscriptions: subs.counts(),
        lastMessageAt,
      };
    },
    subscribe,
    subscribeTokenPrice: (target, listener) =>
      subscribe("G1", target, (e) => {
        if (e.channel === "G1") listener(e);
      }),
    subscribePoolTrades: (target, listener) =>
      subscribe("G2", target, (e) => {
        if (e.channel === "G2") listener(e);
      }),
    subscribeNewTokens: (target, listener) =>
      subscribe("G4", target, (e) => {
        if (e.channel === "G4") listener(e);
      }),
    subscribeSimplePrice: (coinId, listener) =>
      subscribe("C1", coinId, (e) => {
        if (e.channel === "C1") listener(e);
      }),
  };
}
