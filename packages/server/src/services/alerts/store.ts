/**
 * In-memory alert & push subscription store with SHA-256 endpoint hashing, constant-time
 * ownership checks, per-endpoint alert caps, global caps, and per-alert-target cooldowns.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { toDecimalString } from "@upb/core/decimal";
import type { Mint, PriceE18, UnixMs } from "@upb/core/model/amount";

export type AlertDirection = "above" | "below";

export interface PriceAlert {
  readonly id: string;
  readonly mint: Mint;
  readonly symbol: string;
  readonly direction: AlertDirection;
  /** Exact target price in USD × 10^18. */
  readonly targetPriceE18: PriceE18;
  /** Canonical decimal string representation of targetPriceE18. */
  readonly targetPriceUsd: string;
  readonly endpoint: string;
  readonly endpointHash: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly createdAt: UnixMs;
  readonly triggeredAt: UnixMs | null;
  readonly triggeredPriceUsd: string | null;
}

/** Wire-safe view returned to clients: never exposes subscription endpoint or push keys. */
export interface AlertView {
  readonly id: string;
  readonly mint: Mint;
  readonly symbol: string;
  readonly direction: AlertDirection;
  readonly targetPriceUsd: string;
  readonly createdAt: UnixMs;
  readonly triggeredAt: UnixMs | null;
  readonly triggeredPriceUsd: string | null;
}

export interface CreateAlertInput {
  readonly mint: Mint;
  readonly symbol: string;
  readonly direction: AlertDirection;
  readonly targetPriceE18: PriceE18;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export type CreateAlertResult =
  | { readonly ok: true; readonly alert: PriceAlert }
  | { readonly ok: false; readonly reason: "endpoint_cap" | "global_cap" | "cooldown" };

export interface AlertStoreOptions {
  /** Max active alerts per push subscription endpoint (default 20). */
  readonly maxAlertsPerEndpoint?: number;
  /** Max active alerts across all endpoints (default 10_000). */
  readonly maxAlertsTotal?: number;
  /** Cooldown window in ms after an alert fires before the same (endpoint, mint, direction) may re-arm. */
  readonly cooldownMs?: number;
  /** Deterministic ID generator hook for tests. */
  readonly generateId?: () => string;
}

export const DEFAULT_MAX_ALERTS_PER_ENDPOINT = 20;
export const DEFAULT_MAX_ALERTS_TOTAL = 10_000;
export const DEFAULT_ALERT_COOLDOWN_MS = 60_000;

export function hashEndpoint(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && bufA.length > 0 && timingSafeEqual(bufA, bufB);
}

export function toAlertView(alert: PriceAlert): AlertView {
  return {
    id: alert.id,
    mint: alert.mint,
    symbol: alert.symbol,
    direction: alert.direction,
    targetPriceUsd: alert.targetPriceUsd,
    createdAt: alert.createdAt,
    triggeredAt: alert.triggeredAt,
    triggeredPriceUsd: alert.triggeredPriceUsd,
  };
}

export class AlertStore {
  private readonly alerts = new Map<string, PriceAlert>();
  private readonly cooldowns = new Map<string, number>();
  private readonly maxPerEndpoint: number;
  private readonly maxTotal: number;
  private readonly cooldownMs: number;
  private readonly generateId: () => string;

  constructor(options: AlertStoreOptions = {}) {
    this.maxPerEndpoint = Math.max(
      1,
      options.maxAlertsPerEndpoint ?? DEFAULT_MAX_ALERTS_PER_ENDPOINT,
    );
    this.maxTotal = Math.max(1, options.maxAlertsTotal ?? DEFAULT_MAX_ALERTS_TOTAL);
    this.cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_ALERT_COOLDOWN_MS);
    this.generateId = options.generateId ?? (() => `alrt_${randomBytes(12).toString("hex")}`);
  }

  private cooldownKey(endpointHash: string, mint: Mint, direction: AlertDirection): string {
    return `${endpointHash}:${mint}:${direction}`;
  }

  isInCooldown(endpointHash: string, mint: Mint, direction: AlertDirection, now: UnixMs): boolean {
    if (this.cooldownMs <= 0) return false;
    const key = this.cooldownKey(endpointHash, mint, direction);
    const until = this.cooldowns.get(key);
    if (until === undefined) return false;
    if (now >= until) {
      this.cooldowns.delete(key);
      return false;
    }
    return true;
  }

  create(input: CreateAlertInput, now: UnixMs): CreateAlertResult {
    const endpointHash = hashEndpoint(input.endpoint);
    if (this.isInCooldown(endpointHash, input.mint, input.direction, now)) {
      return { ok: false, reason: "cooldown" };
    }
    let endpointActive = 0;
    let totalActive = 0;
    for (const existing of this.alerts.values()) {
      if (existing.triggeredAt !== null) continue;
      totalActive++;
      if (hashesEqual(existing.endpointHash, endpointHash)) endpointActive++;
    }
    if (endpointActive >= this.maxPerEndpoint) {
      return { ok: false, reason: "endpoint_cap" };
    }
    if (totalActive >= this.maxTotal) {
      return { ok: false, reason: "global_cap" };
    }

    const alert: PriceAlert = {
      id: this.generateId(),
      mint: input.mint,
      symbol: input.symbol,
      direction: input.direction,
      targetPriceE18: input.targetPriceE18,
      targetPriceUsd: toDecimalString(input.targetPriceE18, 18),
      endpoint: input.endpoint,
      endpointHash,
      p256dh: input.p256dh,
      auth: input.auth,
      createdAt: now,
      triggeredAt: null,
      triggeredPriceUsd: null,
    };
    this.alerts.set(alert.id, alert);
    return { ok: true, alert };
  }

  get(id: string): PriceAlert | null {
    return this.alerts.get(id) ?? null;
  }

  listByEndpoint(endpoint: string, options?: { activeOnly?: boolean }): PriceAlert[] {
    const targetHash = hashEndpoint(endpoint);
    const activeOnly = options?.activeOnly ?? true;
    const out: PriceAlert[] = [];
    for (const alert of this.alerts.values()) {
      if (!hashesEqual(alert.endpointHash, targetHash)) continue;
      if (activeOnly && alert.triggeredAt !== null) continue;
      out.push(alert);
    }
    return out;
  }

  listActive(): PriceAlert[] {
    const out: PriceAlert[] = [];
    for (const alert of this.alerts.values()) {
      if (alert.triggeredAt === null) out.push(alert);
    }
    return out;
  }

  markTriggered(id: string, triggeredAt: UnixMs, triggeredPriceUsd: string): PriceAlert | null {
    const existing = this.alerts.get(id);
    if (existing === undefined || existing.triggeredAt !== null) return null;
    const updated: PriceAlert = {
      ...existing,
      triggeredAt,
      triggeredPriceUsd,
    };
    this.alerts.set(id, updated);
    if (this.cooldownMs > 0) {
      const key = this.cooldownKey(existing.endpointHash, existing.mint, existing.direction);
      this.cooldowns.set(key, triggeredAt + this.cooldownMs);
    }
    return updated;
  }

  /** Deletes an alert only if the caller proves ownership with the matching endpoint. */
  deleteById(id: string, endpoint: string): boolean {
    const existing = this.alerts.get(id);
    if (existing === undefined) return false;
    const callerHash = hashEndpoint(endpoint);
    if (!hashesEqual(existing.endpointHash, callerHash)) return false;
    return this.alerts.delete(id);
  }
}
