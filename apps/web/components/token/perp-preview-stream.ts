"use client";

/**
 * Visibility-aware real-time SSE subscription for `/api/v1/perps/preview/stream` with
 * seamless 3s `POST /api/v1/perps/preview` polling fallback when EventSource is unavailable.
 */
import { fetchPerpsPreview } from "./perp-exec";
import {
  canExecutePerpsAction,
  type PerpsPreviewItem,
  type PerpsPreviewResponse,
  type PerpsSide,
  type PerpsVenueId,
} from "./provider-groups";

export const VALID_PERP_DECIMAL = /^\d{1,8}(\.\d{1,4})?$/;

export function isPositiveDecimalInput(text: string): boolean {
  return VALID_PERP_DECIMAL.test(text) && !/^0+(\.0+)?$/.test(text);
}

export function pickSelectedPerpVenue(
  prev: PerpsVenueId | null,
  previews: readonly PerpsPreviewItem[],
): PerpsVenueId | null {
  if (prev && previews.some((p) => p.venue === prev)) return prev;
  const bestExec = previews.find((p) => canExecutePerpsAction(p.venue, "open", p));
  return bestExec?.venue ?? previews[0]?.venue ?? null;
}

export function subscribePerpsPreviewStream(
  body: { symbol: string; side: PerpsSide; collateralUsd: string; leverage: number },
  handlers: {
    readonly onPreview: (payload: PerpsPreviewResponse) => void;
    readonly onError: (message: string) => void;
    readonly onLiveChange: (live: boolean) => void;
  },
  fetchFn: typeof fetch = fetch,
): () => void {
  let disposed = false;
  let es: EventSource | null = null;
  let pollTimer: number | null = null;
  let pollCtrl: AbortController | null = null;

  const stopPoll = () => {
    if (pollTimer !== null) window.clearInterval(pollTimer);
    pollTimer = null;
    pollCtrl?.abort();
    pollCtrl = null;
  };
  const stopSse = () => {
    es?.close();
    es = null;
    handlers.onLiveChange(false);
  };
  const startPoll = () => {
    if (disposed || pollTimer !== null) return;
    const run = () => {
      if (disposed || document.visibilityState !== "visible") return;
      pollCtrl?.abort();
      pollCtrl = new AbortController();
      void fetchPerpsPreview(body, pollCtrl.signal, fetchFn)
        .then((p) => {
          if (!disposed) handlers.onPreview(p);
        })
        .catch((err: unknown) => {
          if (!disposed && !(err instanceof DOMException && err.name === "AbortError")) {
            handlers.onError(err instanceof Error ? err.message : "Perp preview failed");
          }
        });
    };
    run();
    pollTimer = window.setInterval(run, 3_000);
  };
  const start = () => {
    if (disposed || document.visibilityState !== "visible") return;
    stopPoll();
    stopSse();
    if (typeof window.EventSource !== "function") return startPoll();
    const qs = new URLSearchParams({
      symbol: body.symbol,
      side: body.side,
      collateralUsd: body.collateralUsd,
      leverage: String(body.leverage),
    }).toString();
    const source = new window.EventSource(`/api/v1/perps/preview/stream?${qs}`);
    es = source;
    source.addEventListener("open", () => {
      if (!disposed && es === source) handlers.onLiveChange(true);
    });
    source.addEventListener("preview", (ev) => {
      if (disposed || es !== source) return;
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as PerpsPreviewResponse;
        if (parsed && Array.isArray(parsed.previews)) {
          handlers.onLiveChange(true);
          handlers.onPreview(parsed);
        }
      } catch {
        // Ignore malformed SSE frames.
      }
    });
    source.addEventListener("preview_error", (ev) => {
      if (disposed || es !== source) return;
      try {
        const err = JSON.parse((ev as MessageEvent<string>).data) as { reason?: string };
        handlers.onError(err.reason ?? "Perp preview unavailable");
      } catch {
        handlers.onError("Perp preview unavailable");
      }
    });
    source.addEventListener("error", () => {
      if (disposed || es !== source) return;
      stopSse();
      startPoll();
    });
  };
  const onVis = () => {
    if (document.visibilityState === "visible") start();
    else {
      stopSse();
      stopPoll();
    }
  };
  start();
  document.addEventListener("visibilitychange", onVis);
  return () => {
    disposed = true;
    stopSse();
    stopPoll();
    document.removeEventListener("visibilitychange", onVis);
  };
}
