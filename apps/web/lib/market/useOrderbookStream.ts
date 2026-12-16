"use client";

/**
 * Live SSE + REST fallback orderbook hook with deterministic per-row flash diffing.
 * Connects via EventSource when `open` is true and the tab is visible, pauses when hidden,
 * falls back cleanly to fast REST polling if SSE fails or completes (`event: done`), and
 * emits alternating CSS animation tokens (`up-a`/`up-b`, `down-a`/`down-b`, `new-a`/`new-b`)
 * whenever a price level's size or the mid-price changes — zero DOM remounts, zero inline styles.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export type RowFlashToken = "up-a" | "up-b" | "down-a" | "down-b" | "new-a" | "new-b";
export type MidTickToken = "up-a" | "up-b" | "down-a" | "down-b";

export interface BookLevelLike {
  readonly price: number;
  readonly size: number;
  readonly total: number;
}

export interface BookSnapshotLike {
  readonly mode?: "l2" | "depth";
  readonly bids: readonly BookLevelLike[];
  readonly asks: readonly BookLevelLike[];
  readonly midPrice: number | null;
}

export interface OrderbookDiffState {
  readonly rowFlash: ReadonlyMap<string, RowFlashToken>;
  readonly midTick: MidTickToken | null;
}

interface PrevBookTracker {
  sizes: Map<string, number>;
  seq: Map<string, number>;
  midPrice: number | null;
  midSeq: number;
  initialized: boolean;
}

const EMPTY_DIFF: OrderbookDiffState = { rowFlash: new Map(), midTick: null };
const FALLBACK_L2_POLL_MS = 1_200;
const FALLBACK_DEPTH_POLL_MS = 4_000;

function emptyTracker(): PrevBookTracker {
  return { sizes: new Map(), seq: new Map(), midPrice: null, midSeq: 0, initialized: false };
}

export function rowKey(side: "ask" | "bid", price: number): string {
  return `${side}:${price}`;
}

/** Pure diff step computing alternating animation tokens for changed levels and mid-price. */
export function computeBookDiff(
  tracker: PrevBookTracker,
  book: BookSnapshotLike,
  prevDiff: OrderbookDiffState,
): OrderbookDiffState {
  const nextSizes = new Map<string, number>();
  const nextFlash = new Map<string, RowFlashToken>();

  const visit = (side: "ask" | "bid", levels: readonly BookLevelLike[]) => {
    for (const lvl of levels) {
      const k = rowKey(side, lvl.price);
      nextSizes.set(k, lvl.size);
      if (!tracker.initialized) continue;
      const oldSize = tracker.sizes.get(k);
      if (oldSize === undefined) {
        const nextSeq = (tracker.seq.get(k) ?? 0) + 1;
        tracker.seq.set(k, nextSeq);
        nextFlash.set(k, nextSeq % 2 === 1 ? "new-a" : "new-b");
      } else if (lvl.size !== oldSize) {
        const nextSeq = (tracker.seq.get(k) ?? 0) + 1;
        tracker.seq.set(k, nextSeq);
        const dir = lvl.size > oldSize ? "up" : "down";
        nextFlash.set(k, `${dir}-${nextSeq % 2 === 1 ? "a" : "b"}` as RowFlashToken);
      } else {
        const kept = prevDiff.rowFlash.get(k);
        if (kept !== undefined) nextFlash.set(k, kept);
      }
    }
  };

  visit("ask", book.asks);
  visit("bid", book.bids);

  let midTick = prevDiff.midTick;
  if (
    tracker.initialized &&
    book.midPrice !== null &&
    tracker.midPrice !== null &&
    book.midPrice !== tracker.midPrice
  ) {
    tracker.midSeq += 1;
    const dir = book.midPrice > tracker.midPrice ? "up" : "down";
    midTick = `${dir}-${tracker.midSeq % 2 === 1 ? "a" : "b"}` as MidTickToken;
  }

  tracker.sizes = nextSizes;
  tracker.midPrice = book.midPrice;
  tracker.initialized = true;
  return { rowFlash: nextFlash, midTick };
}

export interface UseOrderbookStreamOptions<T extends BookSnapshotLike> {
  readonly streamUrl: string | null;
  readonly pollUrl: string | null;
  readonly open: boolean;
  readonly initialData?: T | null | undefined;
  readonly skipNetwork?: boolean;
  readonly fetchFn?: typeof fetch;
}

export interface UseOrderbookStreamResult<T extends BookSnapshotLike> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly live: boolean;
  readonly diff: OrderbookDiffState;
  readonly refresh: () => Promise<void>;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export function useOrderbookStream<T extends BookSnapshotLike>({
  streamUrl,
  pollUrl,
  open,
  initialData = null,
  skipNetwork = false,
  fetchFn = defaultFetch,
}: UseOrderbookStreamOptions<T>): UseOrderbookStreamResult<T> {
  const [data, setData] = useState<T | null>(initialData);
  const [loading, setLoading] = useState<boolean>(open && !skipNetwork && initialData === null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<boolean>(false);
  const [diff, setDiff] = useState<OrderbookDiffState>(EMPTY_DIFF);

  const trackerRef = useRef<PrevBookTracker>(emptyTracker());
  const diffRef = useRef<OrderbookDiffState>(EMPTY_DIFF);

  const applyBook = useCallback((next: T) => {
    const nextDiff = computeBookDiff(trackerRef.current, next, diffRef.current);
    diffRef.current = nextDiff;
    setDiff(nextDiff);
    setData(next);
    setError(null);
    setLoading(false);
  }, []);

  const fetchOnce = useCallback(
    async (signal?: AbortSignal): Promise<T | null> => {
      if (pollUrl === null) return null;
      try {
        const res = await fetchFn(
          pollUrl,
          signal === undefined
            ? { headers: { accept: "application/json" } }
            : { headers: { accept: "application/json" }, signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as T;
        if (signal?.aborted) return null;
        if (payload && Array.isArray(payload.bids) && Array.isArray(payload.asks)) {
          applyBook(payload);
          return payload;
        }
        return null;
      } catch (err: unknown) {
        if (signal?.aborted) return null;
        setError(err instanceof Error ? err.message : "Orderbook unavailable");
        setLoading(false);
        return null;
      }
    },
    [pollUrl, fetchFn, applyBook],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    await fetchOnce();
  }, [fetchOnce]);

  useEffect(() => {
    trackerRef.current = emptyTracker();
    diffRef.current = EMPTY_DIFF;
    setDiff(EMPTY_DIFF);
    setLive(false);
    if (!open || skipNetwork) return;

    let disposed = false;
    let es: EventSource | null = null;
    let pollTimer: number | null = null;
    let pollCtrl: AbortController | null = null;

    const stopPoll = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      pollCtrl?.abort();
      pollCtrl = null;
    };

    const stopSse = () => {
      if (es !== null) {
        es.close();
        es = null;
      }
      setLive(false);
    };

    const startPoll = (intervalMs: number) => {
      if (disposed || pollTimer !== null || pollUrl === null) return;
      const run = () => {
        if (disposed || document.visibilityState !== "visible") return;
        pollCtrl?.abort();
        pollCtrl = new AbortController();
        void fetchOnce(pollCtrl.signal);
      };
      run();
      pollTimer = window.setInterval(run, intervalMs);
    };

    const startStream = () => {
      if (disposed || document.visibilityState !== "visible") return;
      stopPoll();
      stopSse();
      if (streamUrl === null || typeof window.EventSource !== "function") {
        startPoll(FALLBACK_L2_POLL_MS);
        return;
      }
      const source = new window.EventSource(streamUrl);
      es = source;
      source.addEventListener("open", () => {
        if (!disposed && es === source) setLive(true);
      });
      source.addEventListener("book", (ev) => {
        if (disposed || es !== source) return;
        try {
          const parsed = JSON.parse((ev as MessageEvent<string>).data) as T;
          if (parsed && Array.isArray(parsed.bids) && Array.isArray(parsed.asks)) {
            applyBook(parsed);
            setLive(parsed.mode !== "depth");
          }
        } catch {
          // Ignore malformed SSE frames.
        }
      });
      source.addEventListener("done", () => {
        if (disposed || es !== source) return;
        stopSse();
        startPoll(FALLBACK_DEPTH_POLL_MS);
      });
      source.addEventListener("error", () => {
        if (disposed || es !== source) return;
        stopSse();
        startPoll(FALLBACK_L2_POLL_MS);
      });
    };

    if (initialData === null) setLoading(true);
    startStream();

    const onVisible = () => {
      if (document.visibilityState === "visible") startStream();
      else {
        stopSse();
        stopPoll();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      stopSse();
      stopPoll();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open, skipNetwork, streamUrl, pollUrl, initialData, fetchOnce, applyBook]);

  return { data, loading, error, live, diff, refresh };
}
