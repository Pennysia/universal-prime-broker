"use client";

/**
 * EventSource SSE controller and React hook for `GET /api/v1/new-tokens/stream`.
 * Tracks live transport (`"ws"` when backed by CoinGecko WS `G4`, `"polling"` on fallback),
 * pauses while tab is hidden, keeps a bounded memory-only buffer (<= 50 items), and fails closed.
 */
import { useEffect, useState } from "react";
import type { EventSourceLike, VisibilityTargetLike } from "../../lib/market/useLivePriceStream";
import { parseGraduationPayload, parseSnapshotPayload } from "./launchpad-model";
import type {
  LaunchpadStreamItem,
  LaunchpadStreamSnapshot,
  LaunchpadStreamTransport,
} from "./launchpad-types";

export const NEW_TOKENS_STREAM_URL = "/api/v1/new-tokens/stream";
const MAX_CLIENT_STREAM_ITEMS = 50;
const ES_CLOSED = 2;

const OFFLINE_SNAPSHOT: LaunchpadStreamSnapshot = {
  status: "offline",
  transport: null,
  items: [],
  lastEventAt: null,
};

export interface NewTokensStreamControllerDeps {
  readonly url?: string;
  readonly createEventSource?: (url: string) => EventSourceLike;
  readonly visibilityTarget?: VisibilityTargetLike | null;
  readonly onItem?: (item: LaunchpadStreamItem, transport: LaunchpadStreamTransport | null) => void;
}

export interface NewTokensStreamController {
  start(): void;
  stop(): void;
  getSnapshot(): LaunchpadStreamSnapshot;
  subscribe(listener: () => void): () => void;
}

const eventData = (e: MessageEvent<string> | Event): string =>
  "data" in e && typeof e.data === "string" ? e.data : "";

const defaultVis = (): VisibilityTargetLike | null =>
  typeof document !== "undefined" ? document : null;

const defaultEs = (): ((url: string) => EventSourceLike) | null =>
  typeof EventSource !== "undefined" ? (u) => new EventSource(u) : null;

function prependBounded(
  prev: readonly LaunchpadStreamItem[],
  item: LaunchpadStreamItem,
): readonly LaunchpadStreamItem[] {
  const deduped = prev.filter((x) => x.id !== item.id && x.token.mint !== item.token.mint);
  return [item, ...deduped].slice(0, MAX_CLIENT_STREAM_ITEMS);
}

export function createNewTokensStreamController(
  deps: NewTokensStreamControllerDeps = {},
): NewTokensStreamController {
  const url = deps.url ?? NEW_TOKENS_STREAM_URL;
  const vis = deps.visibilityTarget !== undefined ? deps.visibilityTarget : defaultVis();
  const createEs = deps.createEventSource ?? defaultEs();

  let snapshot: LaunchpadStreamSnapshot = OFFLINE_SNAPSHOT;
  let closeEs: (() => void) | null = null;
  let running = false;
  const listeners = new Set<() => void>();

  const emit = (next: LaunchpadStreamSnapshot): void => {
    snapshot = next;
    for (const fn of listeners) fn();
  };

  const closeActive = (): void => {
    closeEs?.();
    closeEs = null;
  };

  const pauseHidden = (): void => {
    closeActive();
    emit({ ...snapshot, status: "stale" });
  };

  const open = (): void => {
    closeActive();
    if (!running || createEs === null) {
      emit({ ...snapshot, status: "offline" });
      return;
    }
    if (vis?.visibilityState === "hidden") {
      pauseHidden();
      return;
    }
    emit({ ...snapshot, status: "connecting" });
    const es = createEs(url);

    const onSnapshot = (e: MessageEvent<string> | Event): void => {
      const parsed = parseSnapshotPayload(eventData(e));
      if (parsed === null) return;
      emit({
        status: "live",
        transport: parsed.transport ?? snapshot.transport,
        items: parsed.items.slice(0, MAX_CLIENT_STREAM_ITEMS),
        lastEventAt: parsed.observedAt ?? snapshot.lastEventAt,
      });
    };

    const onGraduation = (e: MessageEvent<string> | Event): void => {
      const parsed = parseGraduationPayload(eventData(e));
      if (parsed === null) return;
      const transport = parsed.transport ?? snapshot.transport;
      emit({
        status: "live",
        transport,
        items: prependBounded(snapshot.items, parsed.item),
        lastEventAt: parsed.observedAt ?? parsed.item.ts,
      });
      deps.onItem?.(parsed.item, transport);
    };

    const onHeartbeat = (e: MessageEvent<string> | Event): void => {
      try {
        const body = JSON.parse(eventData(e)) as Record<string, unknown>;
        const t = body["transport"];
        const ts = body["ts"];
        emit({
          ...snapshot,
          status: "live",
          transport: t === "ws" || t === "polling" ? t : snapshot.transport,
          lastEventAt: typeof ts === "number" && Number.isFinite(ts) ? ts : snapshot.lastEventAt,
        });
      } catch {
        // Ignore malformed heartbeat frame.
      }
    };

    const onError = (): void => {
      emit({
        ...snapshot,
        status: es.readyState === ES_CLOSED ? "offline" : "stale",
      });
    };

    es.addEventListener("snapshot", onSnapshot);
    es.addEventListener("graduation", onGraduation);
    es.addEventListener("heartbeat", onHeartbeat);
    es.addEventListener("error", onError);

    closeEs = () => {
      es.removeEventListener("snapshot", onSnapshot);
      es.removeEventListener("graduation", onGraduation);
      es.removeEventListener("heartbeat", onHeartbeat);
      es.removeEventListener("error", onError);
      es.close();
    };
  };

  const onVis = (): void => {
    if (running) (vis?.visibilityState === "hidden" ? pauseHidden : open)();
  };

  return {
    start() {
      if (running) return;
      running = true;
      vis?.addEventListener("visibilitychange", onVis);
      open();
    },
    stop() {
      if (!running) return;
      running = false;
      vis?.removeEventListener("visibilitychange", onVis);
      closeActive();
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export interface UseNewTokensStreamOptions {
  readonly enabled?: boolean;
  readonly override?: LaunchpadStreamSnapshot | null;
  readonly onItem?: (item: LaunchpadStreamItem, transport: LaunchpadStreamTransport | null) => void;
}

export function useNewTokensStream(
  options: UseNewTokensStreamOptions = {},
): LaunchpadStreamSnapshot {
  const enabled = options.enabled ?? true;
  const override = options.override ?? null;
  const [snapshot, setSnapshot] = useState<LaunchpadStreamSnapshot>(OFFLINE_SNAPSHOT);

  useEffect(() => {
    if (override !== null || !enabled) {
      setSnapshot(OFFLINE_SNAPSHOT);
      return;
    }
    const ctrl = createNewTokensStreamController({
      ...(options.onItem === undefined ? {} : { onItem: options.onItem }),
    });
    const off = ctrl.subscribe(() => setSnapshot(ctrl.getSnapshot()));
    ctrl.start();
    setSnapshot(ctrl.getSnapshot());
    return () => {
      off();
      ctrl.stop();
    };
  }, [enabled, override, options.onItem]);

  return override ?? snapshot;
}
