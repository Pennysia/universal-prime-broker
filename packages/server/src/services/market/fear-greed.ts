/**
 * Fail-closed Alternative.me Crypto Fear & Greed Index loader (keyless, in-memory SWR cached).
 * Never writes to disk and never synthesizes a value on upstream failure.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import type { SwrCacheFactory } from "../../module";

const FNG_URL = "https://api.alternative.me/fng/?limit=1";
const FNG_FRESH_MS = 10 * 60_000;
const FNG_STALE_MS = 60 * 60_000;
const FNG_TIMEOUT_MS = 5_000;

export interface FearGreedData {
  readonly value: number;
  readonly classification: string;
  readonly observedAt: UnixMs;
}

export interface FearGreedDeps {
  readonly fetch: typeof globalThis.fetch;
  readonly cache: SwrCacheFactory;
  readonly clock: Clock;
}

export interface FearGreedLoader {
  load(): Promise<FearGreedData | null>;
}

/** Parses Alternative.me `/fng/?limit=1` JSON payload; returns null on any malformed value. */
export function parseFearGreed(body: unknown, fallbackNow: UnixMs): FearGreedData | null {
  if (typeof body !== "object" || body === null) return null;
  const data = (body as Record<string, unknown>)["data"];
  if (!Array.isArray(data) || data.length === 0) return null;
  const first = data[0];
  if (typeof first !== "object" || first === null) return null;
  const rec = first as Record<string, unknown>;

  const rawVal = rec["value"];
  const valStr =
    typeof rawVal === "string" ? rawVal.trim() : typeof rawVal === "number" ? String(rawVal) : "";
  if (!/^\d{1,3}$/.test(valStr)) return null;
  const value = Number.parseInt(valStr, 10);
  if (!Number.isInteger(value) || value < 0 || value > 100) return null;

  const rawCls = rec["value_classification"];
  if (typeof rawCls !== "string" || rawCls.trim().length === 0) return null;

  const rawTs = rec["timestamp"];
  let observedAt: UnixMs = fallbackNow;
  if (typeof rawTs === "string" && /^\d{9,12}$/.test(rawTs.trim())) {
    const ms = Number.parseInt(rawTs.trim(), 10) * 1000;
    if (Number.isFinite(ms) && ms > 0) observedAt = ms as UnixMs;
  }

  return {
    value,
    classification: rawCls.trim(),
    observedAt,
  };
}

/** Creates an in-memory SWR-cached Fear & Greed loader with a strict timeout. */
export function createFearGreedLoader(deps: FearGreedDeps): FearGreedLoader {
  const swr = deps.cache.create<FearGreedData | null>("market.fear_greed", {
    freshMs: FNG_FRESH_MS,
    staleMs: FNG_STALE_MS,
    maxEntries: 2,
  });

  async function fetchLive(): Promise<FearGreedData | null> {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), FNG_TIMEOUT_MS);
    try {
      const res = await deps.fetch(FNG_URL, {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      return parseFearGreed(body, deps.clock.now());
    } catch {
      return null;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }

  return {
    async load() {
      const result = await swr.get("fng", () => fetchLive());
      if (result === null) swr.delete("fng");
      return result;
    },
  };
}
