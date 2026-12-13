"use client";

/**
 * Client-side localStorage store for user-defined Stage 5 screener alerts (`upb.screener.alerts`).
 * Stores ONLY user rule references (mint, label, condition, target) — never CoinGecko market data.
 */
import { parseDecimal } from "@upb/core/decimal";
import { rawToUsd } from "@upb/core/format";
import { useCallback, useSyncExternalStore } from "react";

export const SCREENER_ALERTS_KEY = "upb.screener.alerts";
export const SCREENER_ALERTS_EVENT = "upb:screener-alerts";

export type AlertCondition = "price_above" | "price_below" | "change_24h_abs";

export interface ScreenerAlertRule {
  readonly id: string;
  readonly mint: string;
  readonly symbol: string;
  readonly condition: AlertCondition;
  readonly targetStr: string;
  readonly createdAt: number;
}

const TARGET_SCALE = 9;
const MAX_ALERTS = 30;
const EMPTY_ALERTS: readonly ScreenerAlertRule[] = Object.freeze([]);
const UNINITIALIZED = Symbol("alerts-uninitialized");

let cachedRaw: string | null | typeof UNINITIALIZED = UNINITIALIZED;
let cachedList: readonly ScreenerAlertRule[] = EMPTY_ALERTS;
let nextAlertSeq = 0;

function normalizeDec(raw: string): string {
  const trimmed = raw.trim();
  const dot = trimmed.indexOf(".");
  if (dot === -1) return trimmed;
  const frac = trimmed.slice(dot + 1);
  return frac.length <= TARGET_SCALE
    ? trimmed
    : `${trimmed.slice(0, dot + 1)}${frac.slice(0, TARGET_SCALE)}`;
}

/** Formats an observed USD price into a valid positive decimal string for the alert input. */
export function formatDefaultAlertTarget(priceUsd: number | null): string | null {
  if (priceUsd === null || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  const decimals = priceUsd >= 1 ? 2 : priceUsd >= 0.01 ? 4 : priceUsd >= 0.0001 ? 6 : TARGET_SCALE;
  const formatted = priceUsd.toFixed(decimals).replace(/\.?0+$/, "");
  return parsePositiveTarget(formatted) !== null ? formatted : null;
}

/** Parses a positive decimal alert target using exact bigint decimal parsing. */
export function parsePositiveTarget(raw: string): number | null {
  const norm = normalizeDec(raw);
  if (norm === "" || !/^\d+(\.\d+)?$/.test(norm)) return null;
  const parsed = parseDecimal(norm, TARGET_SCALE);
  if (!parsed.ok || parsed.value <= 0n) return null;
  const val = rawToUsd(parsed.value, TARGET_SCALE, 1);
  return val !== null && val > 0 ? val : null;
}

/** Evaluates whether an active user alert rule is currently triggered by observed live metrics. */
export function isAlertTriggered(
  rule: ScreenerAlertRule,
  observed: { readonly priceUsd: number | null; readonly change24hPct: number | null } | null,
): boolean {
  if (observed === null) return false;
  const target = parsePositiveTarget(rule.targetStr);
  if (target === null) return false;
  if (rule.condition === "price_above") {
    return observed.priceUsd !== null && observed.priceUsd >= target;
  }
  if (rule.condition === "price_below") {
    return observed.priceUsd !== null && observed.priceUsd <= target;
  }
  return observed.change24hPct !== null && Math.abs(observed.change24hPct) >= target;
}

/** Human-readable description of a user alert condition. */
export function formatAlertCondition(rule: ScreenerAlertRule): string {
  if (rule.condition === "price_above") return `Price ≥ $${rule.targetStr}`;
  if (rule.condition === "price_below") return `Price ≤ $${rule.targetStr}`;
  return `|24h move| ≥ ${rule.targetStr}%`;
}

function isValidRule(item: unknown): item is ScreenerAlertRule {
  if (typeof item !== "object" || item === null) return false;
  const r = item as Record<string, unknown>;
  const cond = r["condition"];
  return (
    typeof r["id"] === "string" &&
    r["id"].length > 0 &&
    typeof r["mint"] === "string" &&
    r["mint"].length > 0 &&
    typeof r["symbol"] === "string" &&
    r["symbol"].length > 0 &&
    (cond === "price_above" || cond === "price_below" || cond === "change_24h_abs") &&
    typeof r["targetStr"] === "string" &&
    parsePositiveTarget(r["targetStr"]) !== null &&
    typeof r["createdAt"] === "number"
  );
}

function parseRaw(raw: string | null): readonly ScreenerAlertRule[] {
  if (raw === null || raw === "") return EMPTY_ALERTS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_ALERTS;
    const valid = parsed.filter(isValidRule).slice(0, MAX_ALERTS);
    return valid.length > 0 ? valid : EMPTY_ALERTS;
  } catch {
    return EMPTY_ALERTS;
  }
}

function getSnapshot(): readonly ScreenerAlertRule[] {
  if (typeof window === "undefined") return EMPTY_ALERTS;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SCREENER_ALERTS_KEY);
  } catch {
    return EMPTY_ALERTS;
  }
  if (raw === cachedRaw) return cachedList;
  cachedRaw = raw;
  cachedList = parseRaw(raw);
  return cachedList;
}

function getServerSnapshot(): readonly ScreenerAlertRule[] {
  return EMPTY_ALERTS;
}

function persist(next: readonly ScreenerAlertRule[]): void {
  if (typeof window === "undefined") return;
  const trimmed = next.slice(0, MAX_ALERTS);
  const serialized = JSON.stringify(trimmed);
  try {
    window.localStorage.setItem(SCREENER_ALERTS_KEY, serialized);
  } catch {
    // Storage blocked or full; keep in-memory snapshot in sync for session.
  }
  cachedRaw = serialized;
  cachedList = trimmed.length > 0 ? trimmed : EMPTY_ALERTS;
  window.dispatchEvent(new Event(SCREENER_ALERTS_EVENT));
}

function subscribe(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SCREENER_ALERTS_KEY) onStoreChange();
  };
  window.addEventListener(SCREENER_ALERTS_EVENT, onStoreChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SCREENER_ALERTS_EVENT, onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Reads current Stage 5 user alert rules from localStorage. */
export function readScreenerAlerts(): readonly ScreenerAlertRule[] {
  return getSnapshot();
}

/** Adds a validated Stage 5 user alert rule to localStorage and notifies subscribers. */
export function addScreenerAlert(input: {
  readonly mint: string;
  readonly symbol: string;
  readonly condition: AlertCondition;
  readonly targetStr: string;
}): boolean {
  const target = input.targetStr.trim();
  if (input.mint.trim() === "" || parsePositiveTarget(target) === null) return false;
  const now = Date.now();
  nextAlertSeq += 1;
  const id = `${input.mint.slice(0, 8)}-${input.condition}-${now}-${nextAlertSeq}`;
  const nextRule: ScreenerAlertRule = {
    id,
    mint: input.mint.trim(),
    symbol: input.symbol.trim() || input.mint.slice(0, 6),
    condition: input.condition,
    targetStr: target,
    createdAt: now,
  };
  persist([nextRule, ...getSnapshot()]);
  return true;
}

/** Removes a Stage 5 user alert rule by id from localStorage and notifies subscribers. */
export function removeScreenerAlert(id: string): void {
  persist(getSnapshot().filter((r) => r.id !== id));
}

export interface ScreenerAlertsState {
  readonly rules: readonly ScreenerAlertRule[];
  add(input: {
    readonly mint: string;
    readonly symbol: string;
    readonly condition: AlertCondition;
    readonly targetStr: string;
  }): boolean;
  remove(id: string): void;
  hasForMint(mint: string): boolean;
}

/** Subscribes to persistent Stage 5 user alert rules in localStorage. */
export function useScreenerAlerts(): ScreenerAlertsState {
  const rules = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const add = useCallback(addScreenerAlert, []);
  const remove = useCallback(removeScreenerAlert, []);
  const hasForMint = useCallback((mint: string) => rules.some((r) => r.mint === mint), [rules]);
  return { rules, add, remove, hasForMint };
}
