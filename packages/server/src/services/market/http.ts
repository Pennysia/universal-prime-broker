/**
 * Shared upstream HTTP & strict JSON parsing helpers for market intelligence loaders.
 * Every fetch uses injected timers for deterministic timeouts, caps body size, disables
 * redirects, and never leaks credentials or raw upstream error text.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { FetchFn, Secret, Timers } from "@upb/core/model/runtime";

export const GECKOTERMINAL_BASE_URL = "https://api.geckoterminal.com/api/v2";
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8_000;
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface OnchainEndpoint {
  baseUrl: string;
  headers: Record<string, string>;
}

/** Resolves the active on-chain base URL and auth header from the CoinGecko plan. */
export function resolveOnchainEndpoint(
  coingecko: Pick<CoinGecko, "plan">,
  key?: Secret | null,
): OnchainEndpoint {
  const state = coingecko.plan();
  if (state.state === "resolved") {
    const { profile } = state;
    const baseUrl = `${profile.baseUrls.onchain}${profile.onchainPrefix}`;
    const headers: Record<string, string> = {};
    if (profile.keyHeader !== null && key !== null && key !== undefined) {
      headers[profile.keyHeader] = key.reveal();
    }
    return { baseUrl, headers };
  }
  return { baseUrl: GECKOTERMINAL_BASE_URL, headers: {} };
}

export type FetchJsonFailure =
  | "timeout"
  | "rate_limited"
  | "not_found"
  | "http_error"
  | "network_error"
  | "too_large"
  | "bad_json";

export type FetchJsonResult =
  | { ok: true; json: unknown }
  | { ok: false; reason: FetchJsonFailure; status: number | null };

export interface FetchJsonOptions {
  fetch: FetchFn;
  timers: Timers;
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Fetches JSON with bounded body size, no redirects, and timer-backed timeout. */
export async function fetchJsonWithTimeout(options: FetchJsonOptions): Promise<FetchJsonResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = options.timers.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("upstream timeout", "TimeoutError"));
  }, timeoutMs);

  const signal =
    options.signal === undefined
      ? controller.signal
      : AbortSignal.any([options.signal, controller.signal]);

  try {
    const response = await options.fetch(options.url, {
      method: options.method ?? "GET",
      headers: {
        accept: "application/json",
        ...(options.headers ?? {}),
      },
      ...(options.body === undefined ? {} : { body: options.body }),
      signal,
      redirect: "error",
    });

    if (response.status === 404) return { ok: false, reason: "not_found", status: 404 };
    if (response.status === 429) return { ok: false, reason: "rate_limited", status: 429 };
    if (!response.ok) return { ok: false, reason: "http_error", status: response.status };

    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      return { ok: false, reason: "too_large", status: response.status };
    }
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, reason: "bad_json", status: response.status };
    }
  } catch {
    return { ok: false, reason: timedOut ? "timeout" : "network_error", status: null };
  } finally {
    options.timers.clearTimeout(timer);
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Parses a finite number from a JSON number or decimal string; null when absent or non-finite. */
export function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseNonNegNumber(value: unknown): number | null {
  const n = parseFiniteNumber(value);
  return n !== null && n >= 0 ? n : null;
}

export function parsePosNumber(value: unknown): number | null {
  const n = parseFiniteNumber(value);
  return n !== null && n > 0 ? n : null;
}
