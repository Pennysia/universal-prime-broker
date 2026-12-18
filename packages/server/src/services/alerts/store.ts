/**
 * In-memory alert & push subscription store with SHA-256 endpoint hashing, constant-time
 * ownership checks, per-endpoint alert caps, global caps, and per-alert-target cooldowns.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { toDecimalString } from "@upb/core/decimal";
import {
  type Mint,
  type PriceE18,
  priceE18,
  mint as toMint,
  type UnixMs,
  unixMs,
} from "@upb/core/model/amount";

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
  /** Optional file path to atomically persist active alerts across restarts (never stores CoinGecko data). */
  readonly persistPath?: string | null;
}

export const DEFAULT_MAX_ALERTS_PER_ENDPOINT = 20;
export const DEFAULT_MAX_ALERTS_TOTAL = 10_000;
export const DEFAULT_ALERT_COOLDOWN_MS = 60_000;
const MAX_TRIGGERED_HISTORY = 1_000;

export function hashEndpoint(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  return bufA.length === bufB.length && bufA.length > 0 && timingSafeEqual(bufA, bufB);
}

export function toAlertView(a: PriceAlert): AlertView {
  const { id, mint, symbol, direction, targetPriceUsd, createdAt, triggeredAt, triggeredPriceUsd } =
    a;
  return { id, mint, symbol, direction, targetPriceUsd, createdAt, triggeredAt, triggeredPriceUsd };
}

export class AlertStore {
  private readonly alerts = new Map<string, PriceAlert>();
  private readonly cooldowns = new Map<string, number>();
  private readonly maxPerEndpoint: number;
  private readonly maxTotal: number;
  private readonly cooldownMs: number;
  private readonly generateId: () => string;
  private readonly persistPath: string | null;

  constructor(options: AlertStoreOptions = {}) {
    this.maxPerEndpoint = Math.max(
      1,
      options.maxAlertsPerEndpoint ?? DEFAULT_MAX_ALERTS_PER_ENDPOINT,
    );
    this.maxTotal = Math.max(1, options.maxAlertsTotal ?? DEFAULT_MAX_ALERTS_TOTAL);
    this.cooldownMs = Math.max(0, options.cooldownMs ?? DEFAULT_ALERT_COOLDOWN_MS);
    this.generateId = options.generateId ?? (() => `alrt_${randomBytes(12).toString("hex")}`);
    this.persistPath =
      typeof options.persistPath === "string" && options.persistPath.trim() !== ""
        ? options.persistPath.trim()
        : null;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (this.persistPath === null || !existsSync(this.persistPath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.persistPath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        const r =
          typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
        if (
          r === null ||
          typeof r["id"] !== "string" ||
          typeof r["mint"] !== "string" ||
          typeof r["symbol"] !== "string" ||
          (r["direction"] !== "above" && r["direction"] !== "below") ||
          typeof r["targetPriceE18"] !== "string" ||
          typeof r["endpoint"] !== "string" ||
          typeof r["p256dh"] !== "string" ||
          typeof r["auth"] !== "string" ||
          typeof r["createdAt"] !== "number"
        )
          continue;
        const rawE18 = BigInt(r["targetPriceE18"]);
        if (rawE18 <= 0n) continue;
        this.alerts.set(r["id"], {
          id: r["id"],
          mint: toMint(r["mint"]),
          symbol: r["symbol"],
          direction: r["direction"],
          targetPriceE18: priceE18(rawE18),
          targetPriceUsd: toDecimalString(rawE18, 18),
          endpoint: r["endpoint"],
          endpointHash: hashEndpoint(r["endpoint"]),
          p256dh: r["p256dh"],
          auth: r["auth"],
          createdAt: unixMs(r["createdAt"]),
          triggeredAt: typeof r["triggeredAt"] === "number" ? unixMs(r["triggeredAt"]) : null,
          triggeredPriceUsd:
            typeof r["triggeredPriceUsd"] === "string" ? r["triggeredPriceUsd"] : null,
        });
      }
    } catch {
      /* ignore corrupt snapshot */
    }
  }

  private saveToDisk(): void {
    if (this.persistPath === null) return;
    try {
      const rows = [...this.alerts.values()]
        .filter((a) => a.triggeredAt === null)
        .map(({ endpointHash: _h, targetPriceUsd: _u, targetPriceE18, ...rest }) => ({
          ...rest,
          targetPriceE18: targetPriceE18.toString(),
        }));
      mkdirSync(dirname(this.persistPath), { recursive: true });
      const tmp = `${this.persistPath}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(rows), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, this.persistPath);
    } catch {
      // Best-effort local disk mirror.
    }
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
    if (endpointActive >= this.maxPerEndpoint) return { ok: false, reason: "endpoint_cap" };
    if (totalActive >= this.maxTotal) return { ok: false, reason: "global_cap" };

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
    this.saveToDisk();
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

  private pruneHistory(now: UnixMs): void {
    for (const [k, until] of this.cooldowns) if (now >= until) this.cooldowns.delete(k);
    const triggeredIds = [...this.alerts.values()]
      .filter((a) => a.triggeredAt !== null)
      .map((a) => a.id);
    for (let i = 0; i < triggeredIds.length - MAX_TRIGGERED_HISTORY; i += 1) {
      const id = triggeredIds[i];
      if (id !== undefined) this.alerts.delete(id);
    }
  }

  markTriggered(id: string, triggeredAt: UnixMs, triggeredPriceUsd: string): PriceAlert | null {
    const existing = this.alerts.get(id);
    if (existing === undefined || existing.triggeredAt !== null) return null;
    const updated: PriceAlert = { ...existing, triggeredAt, triggeredPriceUsd };
    this.alerts.set(id, updated);
    if (this.cooldownMs > 0) {
      this.cooldowns.set(
        this.cooldownKey(existing.endpointHash, existing.mint, existing.direction),
        triggeredAt + this.cooldownMs,
      );
    }
    this.pruneHistory(triggeredAt);
    this.saveToDisk();
    return updated;
  }

  /** Deletes an alert only if the caller proves ownership with the matching endpoint. */
  deleteById(id: string, endpoint: string): boolean {
    const existing = this.alerts.get(id);
    if (existing === undefined) return false;
    const callerHash = hashEndpoint(endpoint);
    if (!hashesEqual(existing.endpointHash, callerHash)) return false;
    const removed = this.alerts.delete(id);
    if (removed) this.saveToDisk();
    return removed;
  }
}
