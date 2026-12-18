/**
 * Cross-device wallet Watchlist Sync (`access: "public"`):
 * - GET /api/v1/account/watchlist/:wallet — returns synced mints or `mints: null` if unset
 * - PUT /api/v1/account/watchlist/:wallet — Ed25519 wallet signature verified over canonical
 *   message `pennysia:watchlist:<wallet>:<timestampMs>:<mintsCsv>` (5m replay window).
 * Persists only Solana mint addresses + wallet pubkeys (zero CoinGecko data — Hard Rule 13).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isAddress, type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { verifyWalletMessageSignature } from "@upb/solana/tx/verify-message";
import type { Address } from "@upb/solana/types";
import { errorOf, json } from "../../http/respond";
import type { AnyRoute, Route, Schema } from "../../http/types";
import { isOnCurveWallet, parseWalletParam } from "./schemas";

export const WATCHLIST_ROUTE_PATH = "/api/v1/account/watchlist/:wallet";
export const MAX_WATCHLIST_MINTS = 100;
const MAX_WALLETS = 5_000;
const REPLAY_WINDOW_MS = 5 * 60_000;
const MAX_FUTURE_SKEW_MS = 30_000;

export interface WatchlistEntry {
  readonly mints: readonly string[];
  readonly updatedAt: UnixMs;
  readonly signedAt?: number;
}

export interface WatchlistPutBody {
  readonly mints: readonly string[];
  readonly timestampMs: number;
  readonly signature: string;
}

export function watchlistSignMessage(
  wallet: string,
  timestampMs: number,
  mints: readonly string[],
): string {
  return `pennysia:watchlist:${wallet}:${timestampMs}:${mints.join(",")}`;
}

export class WatchlistStore {
  private readonly entries = new Map<string, WatchlistEntry>();
  private readonly persistPath: string | null;

  constructor(persistPath?: string | null) {
    this.persistPath =
      typeof persistPath === "string" && persistPath.trim() !== "" ? persistPath.trim() : null;
    this.load();
  }

  private load(): void {
    if (this.persistPath === null || !existsSync(this.persistPath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.persistPath, "utf8")) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
      for (const [w, val] of Object.entries(parsed as Record<string, unknown>)) {
        if (!isAddress(w) || typeof val !== "object" || val === null) continue;
        const rec = val as Record<string, unknown>;
        if (!Array.isArray(rec["mints"]) || typeof rec["updatedAt"] !== "number") continue;
        const mints = rec["mints"].filter(
          (m): m is string => typeof m === "string" && isAddress(m),
        );
        this.entries.set(w, {
          mints: [...new Set(mints)].slice(0, MAX_WATCHLIST_MINTS),
          updatedAt: unixMs(rec["updatedAt"]),
          ...(typeof rec["signedAt"] === "number" ? { signedAt: rec["signedAt"] } : {}),
        });
      }
    } catch {
      // Corrupt snapshot ignored cleanly.
    }
  }

  private save(): void {
    if (this.persistPath === null) return;
    try {
      const obj: Record<string, WatchlistEntry> = {};
      for (const [w, e] of this.entries) obj[w] = e;
      mkdirSync(dirname(this.persistPath), { recursive: true });
      const tmp = `${this.persistPath}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(obj), { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, this.persistPath);
    } catch {
      // Best-effort local disk mirror.
    }
  }

  get(wallet: string): WatchlistEntry | null {
    return this.entries.get(wallet) ?? null;
  }

  set(wallet: string, mints: readonly string[], now: UnixMs, signedAt?: number): WatchlistEntry {
    if (this.entries.has(wallet)) {
      this.entries.delete(wallet);
    } else if (this.entries.size >= MAX_WALLETS) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const clean = [...new Set(mints.filter(isAddress))].slice(0, MAX_WATCHLIST_MINTS);
    const entry: WatchlistEntry = {
      mints: clean,
      updatedAt: now,
      ...(signedAt !== undefined ? { signedAt } : {}),
    };
    this.entries.set(wallet, entry);
    this.save();
    return entry;
  }
}

const WATCHLIST_PUT_SCHEMA: Schema<WatchlistPutBody> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be a JSON object"] };
    }
    const obj = input as Record<string, unknown>;
    if (!Array.isArray(obj["mints"]) || obj["mints"].length > MAX_WATCHLIST_MINTS) {
      return {
        ok: false,
        issues: [`mints must be an array of at most ${MAX_WATCHLIST_MINTS} addresses`],
      };
    }
    const mints: string[] = [];
    for (const item of obj["mints"]) {
      if (typeof item !== "string" || !isAddress(item.trim())) {
        return { ok: false, issues: ["every mint must be a valid Solana address"] };
      }
      mints.push(item.trim());
    }
    const ts = obj["timestampMs"];
    if (typeof ts !== "number" || !Number.isSafeInteger(ts) || ts <= 0) {
      return { ok: false, issues: ["timestampMs must be a positive Unix ms integer"] };
    }
    const sig = typeof obj["signature"] === "string" ? obj["signature"].trim() : "";
    if (sig.length < 40 || sig.length > 160) {
      return { ok: false, issues: ["signature is required"] };
    }
    return { ok: true, value: { mints: [...new Set(mints)], timestampMs: ts, signature: sig } };
  },
};

export function createWatchlistRoutes(deps: {
  readonly store: WatchlistStore;
  readonly clock: Clock;
}): readonly AnyRoute[] {
  const getRoute: Route<unknown, unknown, Response> = {
    method: "GET",
    path: WATCHLIST_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 2_000,
    async handler(ctx) {
      const wallet = parseWalletParam(ctx.params["wallet"]);
      if (wallet === null) return errorOf("bad_request", { reason: "invalid_wallet" });
      const entry = deps.store.get(wallet);
      return json(
        { wallet, mints: entry?.mints ?? null, updatedAt: entry?.updatedAt ?? null },
        200,
        "no-store",
      );
    },
  };

  const putRoute: Route<unknown, WatchlistPutBody, Response> = {
    method: "POST",
    path: WATCHLIST_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 20, burst: 8 } },
    body: { schema: WATCHLIST_PUT_SCHEMA, maxBytes: 8_192 },
    cache: "no-store",
    deadlineMs: 3_000,
    async handler(ctx) {
      const rawWallet = ctx.params["wallet"] ?? "";
      if (!isOnCurveWallet(rawWallet)) return errorOf("bad_request", { reason: "invalid_wallet" });
      const now = deps.clock.now();
      if (
        ctx.body.timestampMs < now - REPLAY_WINDOW_MS ||
        ctx.body.timestampMs > now + MAX_FUTURE_SKEW_MS
      ) {
        return errorOf("bad_request", { reason: "timestamp_out_of_window" });
      }
      const prev = deps.store.get(rawWallet);
      if (prev?.signedAt !== undefined && ctx.body.timestampMs <= prev.signedAt) {
        return errorOf("bad_request", { reason: "stale_timestamp" });
      }
      const msg = new TextEncoder().encode(
        watchlistSignMessage(rawWallet, ctx.body.timestampMs, ctx.body.mints),
      );
      const valid = await verifyWalletMessageSignature(
        rawWallet as Address,
        msg,
        ctx.body.signature,
      );
      if (!valid) return errorOf("signature_invalid");
      const saved = deps.store.set(rawWallet, ctx.body.mints, now, ctx.body.timestampMs);
      return json(
        { wallet: rawWallet, mints: saved.mints, updatedAt: saved.updatedAt },
        200,
        "no-store",
      );
    },
  };

  return [getRoute, putRoute];
}
