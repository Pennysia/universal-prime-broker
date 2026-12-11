"use client";

/** Abort-safe same-origin JSON fetcher with optional SSR/test initial data. */

import { useCallback, useEffect, useState } from "react";

export type FetchStatus = "idle" | "loading" | "ready" | "error";

export interface DepthFetchState<T> {
  readonly status: FetchStatus;
  readonly data: T | null;
  readonly error: string | null;
  readonly reload: () => void;
}

export function useDepthFetch<T>(
  url: string | null,
  initialData: T | null = null,
): DepthFetchState<T> {
  const [data, setData] = useState<T | null>(initialData);
  const [status, setStatus] = useState<FetchStatus>(
    initialData !== null ? "ready" : url === null ? "idle" : "loading",
  );
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => {
    setNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (url === null) return;
    if (initialData !== null && nonce === 0) {
      setData(initialData);
      setStatus("ready");
      setError(null);
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    setError(null);
    fetch(url, { signal: controller.signal, headers: { accept: "application/json" } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setData(payload);
        setStatus("ready");
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(err instanceof Error ? err.message : "Request failed");
        setStatus("error");
      });
    return () => controller.abort();
  }, [url, initialData, nonce]);

  return { status, data, error, reload };
}
