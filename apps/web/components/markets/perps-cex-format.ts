/**
 * Display formatters & memory-only `/api/v1/market/derivatives` loader for CEX-vs-Onchain
 * perpetual funding edge and basis spread UI components.
 */
import { DASH, MINUS } from "@upb/core/format";
import { useEffect, useState } from "react";
import type {
  ApiErrorEnvelope,
  DerivativesMacroWire,
  PerpsCexEdge,
  PerpsMarketsResponse,
} from "./types";

export function formatFundingEdgeLabel(edge: PerpsCexEdge): string | null {
  const bps = edge.fundingEdge24hBps;
  if (bps === null || !Number.isFinite(bps)) return null;
  const abs = Math.abs(bps);
  if (abs < 0.05) return `0.0 bps/24h vs ${edge.exchangeLabel}`;
  if (bps > 0) return `+${abs.toFixed(1)} bps/24h cheaper than ${edge.exchangeLabel}`;
  return `${MINUS}${abs.toFixed(1)} bps/24h pricier than ${edge.exchangeLabel}`;
}

export function formatSignedBps24h(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  if (Math.abs(bps) < 0.05) return "0.0 bps/24h";
  return `${bps > 0 ? "+" : MINUS}${Math.abs(bps).toFixed(1)} bps/24h`;
}

export function formatBasisSpreadBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  if (Math.abs(bps) < 0.05) return "0.0 bps";
  return `${bps > 0 ? "+" : MINUS}${Math.abs(bps).toFixed(1)} bps`;
}

export function formatSignedPct(value: number | null, digits = 3): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  if (Math.abs(value) < 0.5 * 10 ** -digits) return `${(0).toFixed(digits)}%`;
  const sign = value > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(value).toFixed(digits)}%`;
}

export function formatCexUsdPrice(price: number | null): string {
  if (price === null || !Number.isFinite(price) || price <= 0) return DASH;
  if (price >= 1_000) {
    return `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (price >= 1) return `$${price.toFixed(price >= 100 ? 2 : 4)}`;
  return `$${price.toPrecision(4)}`;
}

// Memory-only single-flight cache (TTL <= 60s, never persisted to disk/localStorage — Rule 13).
const DERIVATIVES_MEM_TTL_MS = 45_000;
let memCache: { readonly wire: DerivativesMacroWire; readonly at: number } | null = null;
let inflight: Promise<DerivativesMacroWire | null> | null = null;

export function fetchDerivativesCached(
  fetchFn?: typeof fetch,
): Promise<DerivativesMacroWire | null> {
  if (fetchFn === undefined) {
    const now = Date.now();
    if (memCache !== null && now - memCache.at < DERIVATIVES_MEM_TTL_MS) {
      return Promise.resolve(memCache.wire);
    }
    if (inflight !== null) return inflight;
  }
  const doFetch = fetchFn ?? ((input, init) => fetch(input, init));
  const req = doFetch("/api/v1/market/derivatives", { headers: { accept: "application/json" } })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as DerivativesMacroWire;
      if (!Array.isArray(body.tickers)) return null;
      if (fetchFn === undefined) memCache = { wire: body, at: Date.now() };
      return body;
    })
    .catch(() => null)
    .finally(() => {
      if (fetchFn === undefined) inflight = null;
    });
  if (fetchFn === undefined) inflight = req;
  return req;
}

/** Shared client hook loading all 40 CoinGecko derivatives tickers (memory-only). */
export function useDerivativesMacro(
  initialData?: DerivativesMacroWire | null,
  fetchFn?: typeof fetch,
): { readonly data: DerivativesMacroWire | null; readonly loading: boolean } {
  const [data, setData] = useState<DerivativesMacroWire | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData === undefined);

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    void fetchDerivativesCached(fetchFn).then((wire) => {
      if (!active) return;
      if (wire !== null) setData(wire);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [initialData, fetchFn]);

  return { data, loading };
}

export type PerpsMarketsLoadResult =
  | { readonly ok: true; readonly data: PerpsMarketsResponse }
  | { readonly ok: false; readonly aborted: boolean; readonly message: string };

export async function fetchPerpsMarketsLive(signal?: AbortSignal): Promise<PerpsMarketsLoadResult> {
  try {
    const init: RequestInit =
      signal === undefined
        ? { headers: { accept: "application/json" } }
        : { headers: { accept: "application/json" }, signal };
    const response = await fetch("/api/v1/perps/markets", init);
    const body = (await response.json().catch(() => null)) as
      | PerpsMarketsResponse
      | ApiErrorEnvelope
      | null;
    if (!response.ok || body === null || !("marketsBySymbol" in body)) {
      return {
        ok: false,
        aborted: false,
        message:
          (body as ApiErrorEnvelope | null)?.error?.message ??
          "Unable to load live Solana perps markets right now.",
      };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, aborted: true, message: "" };
    }
    return {
      ok: false,
      aborted: false,
      message: "Unable to reach the Solana perps market feed.",
    };
  }
}
