/**
 * Operator circuit breakers and notional caps (fail closed).
 * Pure config parsing takes an injected record so host env vars are only read in packages/config.
 */
import type { UnixMs } from "@upb/core/model/amount";

export const ROLLING_24H_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_TRACKED_WALLETS = 50_000;

export const OPERATOR_CONTROL_ENV_KEYS = [
  "OPS_ORDERS_PAUSED",
  "OPS_PAUSED_SOURCES",
  "OPS_MAX_ORDER_USD",
  "OPS_WALLET_DAILY_USD",
] as const;

export type OperatorControlEnvKey = (typeof OPERATOR_CONTROL_ENV_KEYS)[number];

export interface OperatorControls {
  readonly ordersPaused: boolean;
  readonly pausedSources: ReadonlySet<string>;
  readonly maxOrderUsd: number | null;
  readonly walletDailyUsd: number | null;
}

/** Static controls snapshot or live getter backed by RuntimeAdminConfig. */
export type OperatorControlsSource = OperatorControls | (() => OperatorControls);

export function resolveOperatorControls(source: OperatorControlsSource): OperatorControls {
  return typeof source === "function" ? source() : source;
}

export type OrderBlockReason =
  | "orders_paused"
  | "source_paused"
  | "order_cap_exceeded"
  | "wallet_daily_cap_exceeded";

export type OrderAllowedResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: OrderBlockReason; readonly detail: string };

export interface OrderCheckInput {
  readonly wallet: string;
  /** USD notional of the order; null when reference pricing is unavailable. */
  readonly orderUsd: number | null;
  readonly provider: string;
  readonly now: UnixMs | number;
}

export class OperatorControlsError extends Error {
  override readonly name = "OperatorControlsError";
  readonly variable: OperatorControlEnvKey;

  constructor(variable: OperatorControlEnvKey, reason: string) {
    super(`${variable}: ${reason}`);
    this.variable = variable;
  }
}

const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function parseBooleanFlag(variable: OperatorControlEnvKey, raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "" || trimmed === "0" || trimmed === "false" || trimmed === "no") return false;
  if (trimmed === "1" || trimmed === "true" || trimmed === "yes") return true;
  throw new OperatorControlsError(variable, "expected boolean (true/false/1/0)");
}

function parsePositiveUsd(variable: OperatorControlEnvKey, raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) {
    throw new OperatorControlsError(variable, "expected positive finite USD number");
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new OperatorControlsError(variable, "must be a positive finite USD amount");
  }
  return parsed;
}

function parsePausedSources(raw: string | undefined): ReadonlySet<string> {
  if (raw === undefined || raw.trim() === "") return new Set<string>();
  const out = new Set<string>();
  for (const part of raw.split(",")) {
    const id = part.trim().toLowerCase();
    if (id === "" || !SOURCE_ID_PATTERN.test(id)) {
      throw new OperatorControlsError(
        "OPS_PAUSED_SOURCES",
        "must be a comma-separated list of provider identifiers",
      );
    }
    out.add(id);
  }
  return out;
}

/**
 * Pure parser for operator controls. Fails closed by throwing OperatorControlsError on any
 * malformed value rather than guessing or silently disabling a safeguard.
 */
export function parseOperatorControls(
  env: Readonly<Record<string, string | undefined>>,
): OperatorControls {
  return {
    ordersPaused: parseBooleanFlag("OPS_ORDERS_PAUSED", env["OPS_ORDERS_PAUSED"]),
    pausedSources: parsePausedSources(env["OPS_PAUSED_SOURCES"]),
    maxOrderUsd: parsePositiveUsd("OPS_MAX_ORDER_USD", env["OPS_MAX_ORDER_USD"]),
    walletDailyUsd: parsePositiveUsd("OPS_WALLET_DAILY_USD", env["OPS_WALLET_DAILY_USD"]),
  };
}

interface SpendEntry {
  readonly usd: number;
  readonly at: number;
}

/**
 * Tracks per-wallet rolling 24-hour USD notional spend with bounded memory.
 */
export class WalletDailyTracker {
  private readonly maxWallets: number;
  private readonly windowMs: number;
  private readonly entries = new Map<string, SpendEntry[]>();

  constructor(options: { maxWallets?: number; windowMs?: number } = {}) {
    const maxWallets = options.maxWallets ?? DEFAULT_MAX_TRACKED_WALLETS;
    const windowMs = options.windowMs ?? ROLLING_24H_MS;
    if (!Number.isSafeInteger(maxWallets) || maxWallets < 1) {
      throw new RangeError("WalletDailyTracker: maxWallets must be an integer >= 1");
    }
    if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
      throw new RangeError("WalletDailyTracker: windowMs must be an integer >= 1");
    }
    this.maxWallets = maxWallets;
    this.windowMs = windowMs;
  }

  private pruneList(wallet: string, now: number): SpendEntry[] {
    const list = this.entries.get(wallet);
    if (list === undefined) return [];
    const cutoff = now - this.windowMs;
    let drop = 0;
    while (drop < list.length && (list[drop]?.at ?? Number.NEGATIVE_INFINITY) <= cutoff) {
      drop += 1;
    }
    if (drop > 0) list.splice(0, drop);
    if (list.length === 0) {
      this.entries.delete(wallet);
      return [];
    }
    return list;
  }

  /** Rolling 24h USD notional recorded for `wallet` at `now`. */
  spent(wallet: string, now: UnixMs | number): number {
    const list = this.pruneList(wallet, now);
    let total = 0;
    for (const item of list) total += item.usd;
    return total;
  }

  /** Records a new order's USD notional for `wallet` and returns the updated rolling total. */
  record(wallet: string, usd: number, now: UnixMs | number): number {
    if (!Number.isFinite(usd) || usd < 0) {
      throw new RangeError("WalletDailyTracker: usd must be a finite non-negative number");
    }
    if (!Number.isFinite(now)) {
      throw new RangeError("WalletDailyTracker: now must be finite");
    }
    const list = this.pruneList(wallet, now);
    this.entries.delete(wallet);
    list.push({ usd, at: now });
    this.entries.set(wallet, list);
    if (this.entries.size > this.maxWallets) {
      this.prune(now);
      while (this.entries.size > this.maxWallets) {
        const oldest = this.entries.keys().next().value;
        if (oldest === undefined) break;
        this.entries.delete(oldest);
      }
    }
    let total = 0;
    for (const item of list) total += item.usd;
    return total;
  }

  /** Prunes expired entries across all wallets, returning how many wallets became empty. */
  prune(now: UnixMs | number): number {
    let removed = 0;
    for (const wallet of [...this.entries.keys()]) {
      const before = this.entries.has(wallet);
      this.pruneList(wallet, now);
      if (before && !this.entries.has(wallet)) removed += 1;
    }
    return removed;
  }

  size(): number {
    return this.entries.size;
  }
}

function isValidOrderUsd(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0;
}

/**
 * Evaluates all operator circuit breakers in order. Fails closed when a cap is active and the
 * order's USD notional is missing or non-finite.
 */
export function checkOrderAllowed(
  controls: OperatorControls,
  tracker: WalletDailyTracker,
  input: OrderCheckInput,
): OrderAllowedResult {
  if (controls.ordersPaused) {
    return {
      ok: false,
      reason: "orders_paused",
      detail: "Order execution is paused by operator controls",
    };
  }

  const provider = input.provider.trim().toLowerCase();
  if (provider === "" || controls.pausedSources.has(provider)) {
    return {
      ok: false,
      reason: "source_paused",
      detail:
        provider === ""
          ? "Provider identifier is missing"
          : `Provider ${provider} is paused by operator controls`,
    };
  }

  if (controls.maxOrderUsd !== null) {
    if (!isValidOrderUsd(input.orderUsd)) {
      return {
        ok: false,
        reason: "order_cap_exceeded",
        detail: "Order USD notional is unavailable while per-order cap is active",
      };
    }
    if (input.orderUsd > controls.maxOrderUsd) {
      return {
        ok: false,
        reason: "order_cap_exceeded",
        detail: `Order notional exceeds max per-order cap of ${controls.maxOrderUsd} USD`,
      };
    }
  }

  if (controls.walletDailyUsd !== null) {
    if (!isValidOrderUsd(input.orderUsd)) {
      return {
        ok: false,
        reason: "wallet_daily_cap_exceeded",
        detail: "Order USD notional is unavailable while wallet daily cap is active",
      };
    }
    const spent = tracker.spent(input.wallet, input.now);
    if (spent + input.orderUsd > controls.walletDailyUsd) {
      return {
        ok: false,
        reason: "wallet_daily_cap_exceeded",
        detail: `Wallet rolling 24h notional would exceed daily cap of ${controls.walletDailyUsd} USD`,
      };
    }
  }

  return { ok: true };
}
