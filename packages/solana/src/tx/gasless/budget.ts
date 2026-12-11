/**
 * Gasless sponsorship lamport budget tracker (all bigint, fail closed).
 * Enforces per-transaction, global daily, and per-wallet daily lamport ceilings with UTC day
 * rollover and bounded per-wallet state.
 */
import type { Address } from "@solana/kit";
import type { UnixMs } from "@upb/core/model/amount";
import type { GaslessBudgetState, GaslessConfig } from "./types";

export type GaslessBudgetReason =
  | "gasless_disabled"
  | "invalid_lamports"
  | "tx_cap_exceeded"
  | "global_daily_cap_exceeded"
  | "wallet_daily_cap_exceeded";

export type GaslessBudgetCheckResult =
  | {
      readonly ok: true;
      readonly remainingGlobalLamports: bigint;
      readonly remainingWalletLamports: bigint;
    }
  | { readonly ok: false; readonly reason: GaslessBudgetReason; readonly detail: string };

const MS_PER_DAY = 86_400_000;

/** Formats a UnixMs timestamp as UTC day key "YYYY-MM-DD" without locale dependencies. */
export function utcDayKey(now: UnixMs | number): string {
  const days = Math.floor(now / MS_PER_DAY);
  const d = new Date(days * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export class GaslessBudgetTracker {
  private readonly config: Pick<
    GaslessConfig,
    "enabled" | "maxLamports" | "dailyLamports" | "perWalletDailyLamports"
  >;
  private currentDay: string | null = null;
  private globalSpent = 0n;
  private readonly perWallet = new Map<Address, bigint>();

  constructor(
    config: Pick<
      GaslessConfig,
      "enabled" | "maxLamports" | "dailyLamports" | "perWalletDailyLamports"
    >,
  ) {
    this.config = config;
  }

  private ensureDay(now: UnixMs | number): string {
    const key = utcDayKey(now);
    if (this.currentDay !== key) {
      this.currentDay = key;
      this.globalSpent = 0n;
      this.perWallet.clear();
    }
    return key;
  }

  /** Read-only check against per-tx, global daily, and per-wallet daily lamport caps. */
  check(wallet: Address, lamports: bigint, now: UnixMs | number): GaslessBudgetCheckResult {
    if (!this.config.enabled) {
      return { ok: false, reason: "gasless_disabled", detail: "Gasless sponsorship is disabled" };
    }
    if (
      lamports <= 0n ||
      this.config.maxLamports <= 0n ||
      this.config.dailyLamports <= 0n ||
      this.config.perWalletDailyLamports <= 0n
    ) {
      return {
        ok: false,
        reason: "invalid_lamports",
        detail: "Lamport amount and configured caps must be strictly positive",
      };
    }

    this.ensureDay(now);

    if (lamports > this.config.maxLamports) {
      return {
        ok: false,
        reason: "tx_cap_exceeded",
        detail: `Requested ${lamports} lamports exceeds per-tx cap of ${this.config.maxLamports}`,
      };
    }

    const nextGlobal = this.globalSpent + lamports;
    if (nextGlobal > this.config.dailyLamports) {
      return {
        ok: false,
        reason: "global_daily_cap_exceeded",
        detail: `Global daily budget of ${this.config.dailyLamports} lamports would be exceeded`,
      };
    }

    const walletUsed = this.perWallet.get(wallet) ?? 0n;
    const nextWallet = walletUsed + lamports;
    if (nextWallet > this.config.perWalletDailyLamports) {
      return {
        ok: false,
        reason: "wallet_daily_cap_exceeded",
        detail: `Per-wallet daily budget of ${this.config.perWalletDailyLamports} lamports would be exceeded`,
      };
    }

    return {
      ok: true,
      remainingGlobalLamports: this.config.dailyLamports - nextGlobal,
      remainingWalletLamports: this.config.perWalletDailyLamports - nextWallet,
    };
  }

  /** Atomically verifies and debits lamports; leaves state unchanged on refusal. */
  reserve(wallet: Address, lamports: bigint, now: UnixMs | number): GaslessBudgetCheckResult {
    const verdict = this.check(wallet, lamports, now);
    if (!verdict.ok) return verdict;
    this.globalSpent += lamports;
    const prev = this.perWallet.get(wallet) ?? 0n;
    this.perWallet.set(wallet, prev + lamports);
    return verdict;
  }

  /** Releases previously reserved lamports on pre-send failure (clamped at 0n). */
  release(wallet: Address, lamports: bigint, now: UnixMs | number): void {
    if (lamports <= 0n) return;
    const key = utcDayKey(now);
    if (this.currentDay !== key) return;
    this.globalSpent = this.globalSpent > lamports ? this.globalSpent - lamports : 0n;
    const prev = this.perWallet.get(wallet) ?? 0n;
    if (prev <= lamports) {
      this.perWallet.delete(wallet);
    } else {
      this.perWallet.set(wallet, prev - lamports);
    }
  }

  walletSpent(wallet: Address, now: UnixMs | number): bigint {
    this.ensureDay(now);
    return this.perWallet.get(wallet) ?? 0n;
  }

  state(now: UnixMs | number): GaslessBudgetState {
    const dayKey = this.ensureDay(now);
    const remaining =
      this.config.dailyLamports > this.globalSpent
        ? this.config.dailyLamports - this.globalSpent
        : 0n;
    return {
      dayKey,
      globalSpentLamports: this.globalSpent,
      globalRemainingLamports: remaining,
      dailyLimitLamports: this.config.dailyLamports,
      walletCount: this.perWallet.size,
    };
  }
}
