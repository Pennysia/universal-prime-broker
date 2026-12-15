"use client";

/**
 * Shared EventSource SSE hook for `GET /api/v1/stream?mints=...`.
 * Deduplicates and chunks mints (<= 50 per server limit), pauses while hidden, tracks per-mint
 * direction flash, and fails closed on missing/error ticks or disconnects. Memory-only state.
 */
import { isAddress } from "@upb/core/model/amount";
import { useEffect, useState } from "react";

export const MAX_STREAM_MINTS_PER_CONNECTION = 50;
export const DEFAULT_STREAM_PATH = "/api/v1/stream";
export type PriceDirection = "up" | "down" | "flat";
export type StreamConnectionStatus = "connecting" | "live" | "stale" | "offline";

export interface LivePriceTick {
  readonly priceUsd: number | null;
  readonly observedAt: number | null;
  readonly reason: string | null;
  readonly direction: PriceDirection;
}

export interface LivePriceStreamSnapshot {
  readonly status: StreamConnectionStatus;
  readonly ticks: Readonly<Record<string, LivePriceTick>>;
  readonly lastHeartbeatAt: number | null;
  readonly lastErrorReason: string | null;
}

export interface EventSourceLike {
  readonly readyState: number;
  addEventListener(type: string, fn: (event: MessageEvent<string> | Event) => void): void;
  removeEventListener(type: string, fn: (event: MessageEvent<string> | Event) => void): void;
  close(): void;
}
export interface VisibilityTargetLike {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}
export interface LivePriceStreamControllerDeps {
  readonly mints: readonly string[];
  readonly basePath?: string;
  readonly createEventSource?: (url: string) => EventSourceLike;
  readonly visibilityTarget?: VisibilityTargetLike | null;
}
export interface LivePriceStreamController {
  start(): void;
  stop(): void;
  getSnapshot(): LivePriceStreamSnapshot;
  subscribe(listener: () => void): () => void;
}
export interface UseLivePriceStreamOptions {
  readonly enabled?: boolean | undefined;
  readonly basePath?: string | undefined;
  readonly override?: LivePriceStreamSnapshot | null | undefined;
}

const OFFLINE_SNAPSHOT: LivePriceStreamSnapshot = {
  status: "offline",
  ticks: {},
  lastHeartbeatAt: null,
  lastErrorReason: null,
};
const ES_CLOSED = 2;

export const normalizeStreamMints = (mints: readonly string[]): string[] =>
  [...new Set(mints.map((raw) => raw.trim()).filter(isAddress))].sort();

export function chunkStreamMints(
  mints: readonly string[],
  maxPerChunk = MAX_STREAM_MINTS_PER_CONNECTION,
): string[][] {
  const normalized = normalizeStreamMints(mints);
  const size = Math.max(1, Math.min(MAX_STREAM_MINTS_PER_CONNECTION, Math.floor(maxPerChunk)));
  const out: string[][] = [];
  for (let i = 0; i < normalized.length; i += size) out.push(normalized.slice(i, i + size));
  return out;
}

export const buildStreamUrl = (chunk: readonly string[], basePath = DEFAULT_STREAM_PATH): string =>
  chunk.length === 0 ? basePath : `${basePath}?mints=${chunk.join(",")}`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const eventData = (e: MessageEvent<string> | Event): string =>
  "data" in e && typeof e.data === "string" ? e.data : "";

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

function failCloseTicks(
  prev: Readonly<Record<string, LivePriceTick>>,
  mints: readonly string[],
  reason: string,
  keepObservedAt: boolean,
): Record<string, LivePriceTick> {
  const next: Record<string, LivePriceTick> = { ...prev };
  for (const mint of mints) {
    const observedAt = keepObservedAt ? (prev[mint]?.observedAt ?? null) : null;
    next[mint] = { priceUsd: null, observedAt, reason, direction: "flat" };
  }
  return next;
}

function directionFor(prev: LivePriceTick | undefined, nextPrice: number): PriceDirection {
  if (prev === undefined || prev.reason !== null || prev.priceUsd === null) return "flat";
  return nextPrice > prev.priceUsd ? "up" : nextPrice < prev.priceUsd ? "down" : "flat";
}

function aggregateStatus(statuses: readonly StreamConnectionStatus[]): StreamConnectionStatus {
  if (statuses.length === 0) return "offline";
  if (statuses.includes("stale")) return "stale";
  if (statuses.every((s) => s === "live")) return "live";
  return statuses.includes("connecting") ? "connecting" : "offline";
}

/** Pure reducer applying one `event: market` payload for a chunk; always fails closed. */
export function applyMarketEventPayload(
  prevTicks: Readonly<Record<string, LivePriceTick>>,
  chunk: readonly string[],
  rawJson: string,
): {
  ticks: Record<string, LivePriceTick>;
  chunkStatus: StreamConnectionStatus;
  errorReason: string | null;
} {
  const stale = (errorReason: string) => ({
    ticks: failCloseTicks(prevTicks, chunk, errorReason, false),
    chunkStatus: "stale" as const,
    errorReason,
  });
  const parsed = parseJson(rawJson);
  if (!isRecord(parsed)) return stale("invalid_payload");
  if (typeof parsed["reason"] === "string") return stale(parsed["reason"]);
  if (!Array.isArray(parsed["prices"])) return stale("invalid_payload");

  const nextTicks = failCloseTicks(prevTicks, chunk, "price_unavailable", false);
  let hasValid = false;
  for (const item of parsed["prices"]) {
    if (!isRecord(item) || typeof item["mint"] !== "string" || !isAddress(item["mint"])) continue;
    const p = item["priceUsd"];
    const t = item["observedAt"];
    if (!isFiniteNum(p) || p <= 0 || !isFiniteNum(t)) continue;
    hasValid = true;
    const direction = directionFor(prevTicks[item["mint"]], p);
    nextTicks[item["mint"]] = { priceUsd: p, observedAt: t, reason: null, direction };
  }
  return {
    ticks: nextTicks,
    chunkStatus: hasValid ? "live" : "stale",
    errorReason: hasValid ? null : "price_unavailable",
  };
}

const defaultVis = (): VisibilityTargetLike | null =>
  typeof document !== "undefined" ? document : null;
const defaultEs = (): ((url: string) => EventSourceLike) | null =>
  typeof EventSource !== "undefined" ? (u) => new EventSource(u) : null;

/** Framework-free SSE controller supporting visibility pause/resume and chunked streams. */
export function createLivePriceStreamController(
  deps: LivePriceStreamControllerDeps,
): LivePriceStreamController {
  const chunks = chunkStreamMints(deps.mints);
  const basePath = deps.basePath ?? DEFAULT_STREAM_PATH;
  const vis = deps.visibilityTarget !== undefined ? deps.visibilityTarget : defaultVis();
  const createEs = deps.createEventSource ?? defaultEs();

  let snapshot: LivePriceStreamSnapshot = OFFLINE_SNAPSHOT;
  let statuses: StreamConnectionStatus[] = chunks.map(() => "offline");
  let closers: (() => void)[] = [];
  let running = false;
  const listeners = new Set<() => void>();

  const emit = (next: LivePriceStreamSnapshot) => {
    snapshot = next;
    for (const fn of listeners) fn();
  };
  const closeAll = () => {
    for (const close of closers) close();
    closers = [];
  };
  const emitFailClosed = (mints: readonly string[], reason: string) =>
    emit({
      ...snapshot,
      status: aggregateStatus(statuses),
      ticks: failCloseTicks(snapshot.ticks, mints, reason, true),
      lastErrorReason: reason,
    });
  const pauseHidden = () => {
    closeAll();
    statuses = chunks.map(() => "stale");
    emitFailClosed(chunks.flat(), "stream_paused");
  };
  const openAll = () => {
    closeAll();
    if (!running || chunks.length === 0 || createEs === null) {
      statuses = chunks.map(() => "offline");
      return emit({ ...snapshot, status: "offline" });
    }
    if (vis?.visibilityState === "hidden") return pauseHidden();
    statuses = chunks.map(() => "connecting");
    emit({ ...snapshot, status: "connecting", lastErrorReason: null });
    closers = chunks.map((chunk, idx) => {
      const es = createEs(buildStreamUrl(chunk, basePath));
      const onMarket = (e: MessageEvent<string> | Event) => {
        const res = applyMarketEventPayload(snapshot.ticks, chunk, eventData(e));
        statuses[idx] = res.chunkStatus;
        emit({
          ...snapshot,
          status: aggregateStatus(statuses),
          ticks: res.ticks,
          lastErrorReason: res.errorReason,
        });
      };
      const onBeat = (e: MessageEvent<string> | Event) => {
        const body = parseJson(eventData(e));
        if (isRecord(body) && isFiniteNum(body["ts"]))
          emit({ ...snapshot, lastHeartbeatAt: body["ts"] });
      };
      const onError = () => {
        statuses[idx] = es.readyState === ES_CLOSED ? "offline" : "stale";
        emitFailClosed(chunk, "stream_disconnected");
      };
      es.addEventListener("market", onMarket);
      es.addEventListener("heartbeat", onBeat);
      es.addEventListener("error", onError);
      return () => {
        es.removeEventListener("market", onMarket);
        es.removeEventListener("heartbeat", onBeat);
        es.removeEventListener("error", onError);
        es.close();
      };
    });
  };
  const onVis = () => {
    if (running) (vis?.visibilityState === "hidden" ? pauseHidden : openAll)();
  };

  return {
    start() {
      if (running) return;
      running = true;
      vis?.addEventListener("visibilitychange", onVis);
      openAll();
    },
    stop() {
      if (!running) return;
      running = false;
      vis?.removeEventListener("visibilitychange", onVis);
      closeAll();
      statuses = chunks.map(() => "offline");
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** React hook subscribing to live SSE market prices for the given Solana mints. */
export function useLivePriceStream(
  mints: readonly string[],
  options?: UseLivePriceStreamOptions,
): LivePriceStreamSnapshot {
  const enabled = options?.enabled ?? true;
  const basePath = options?.basePath ?? DEFAULT_STREAM_PATH;
  const override = options?.override ?? null;
  const mintsKey = normalizeStreamMints(mints).join(",");
  const [snapshot, setSnapshot] = useState<LivePriceStreamSnapshot>(OFFLINE_SNAPSHOT);

  useEffect(() => {
    if (override !== null || !enabled || mintsKey.length === 0) {
      setSnapshot(OFFLINE_SNAPSHOT);
      return;
    }
    const ctrl = createLivePriceStreamController({ mints: mintsKey.split(","), basePath });
    const off = ctrl.subscribe(() => setSnapshot(ctrl.getSnapshot()));
    ctrl.start();
    setSnapshot(ctrl.getSnapshot());
    return () => {
      off();
      ctrl.stop();
    };
  }, [mintsKey, enabled, basePath, override]);

  return override ?? snapshot;
}
