/**
 * Per-URL pacing (design 5.2). The public endpoint allows about 100 requests per 10 s per IP
 * and 40 per method; we stay at 8/s overall and 3/s per method, counted over a 10 s window so
 * a batch of 10 items (each item counted) still fits. A 429 starts a back-off during which
 * every call fails at once: we never retry into a 429.
 */
import type { Clock, Timers } from "@upb/core/model/runtime";
import { RpcError } from "./transport";

export interface PaceLimits {
  windowMs: number;
  /** Items per window, all methods. */
  overall: number;
  /** Items per window, per method. */
  perMethod: number;
  /** Tighter per-method limits for named methods (items per window). */
  methods?: Readonly<Record<string, number>>;
  /** Named methods sent one item at a time, at least this many ms apart. */
  spacingMs?: Readonly<Record<string, number>>;
  /** Calls fail at once for this long after a 429. */
  backOffMs: number;
  /** A call that would wait longer fails as `paced` instead. */
  maxWaitMs: number;
}

/** 8 req/s overall and 3 req/s per method, over 10 s; 5 s back-off after a 429. */
export const PUBLIC_RPC_LIMITS: Readonly<PaceLimits> = Object.freeze({
  windowMs: 10_000,
  overall: 80,
  perMethod: 30,
  backOffMs: 5_000,
  maxWaitMs: 15_000,
});

/** Solana's public mainnet endpoint (the default SOLANA_RPC_URL). */
export const PUBLIC_MAINNET_ORIGIN = "https://api.mainnet-beta.solana.com";

/**
 * The public mainnet endpoint, which is stricter than documented: on 2026-12-10 one batch of 10
 * getTransaction calls made it refuse that method for about 17 s, while 24 single calls 1.3 s
 * apart all passed. So getTransaction goes one at a time, 1.3 s apart.
 */
export const PUBLIC_MAINNET_LIMITS: Readonly<PaceLimits> = Object.freeze({
  ...PUBLIC_RPC_LIMITS,
  spacingMs: Object.freeze({ getTransaction: 1_300 }),
});

/** The pacing limits for an RPC origin: the public mainnet endpoint's, else the default. */
export function limitsFor(origin: string): Readonly<PaceLimits> {
  return origin === PUBLIC_MAINNET_ORIGIN ? PUBLIC_MAINNET_LIMITS : PUBLIC_RPC_LIMITS;
}

export interface Pacer {
  /** The most items of `method` one request may carry. */
  maxCost(method: string): number;
  /** Waits until `cost` more items of `method` fit; throws RpcError when it cannot. */
  acquire(method: string, cost?: number): Promise<void>;
  /** Records a 429 from upstream: starts the back-off. */
  rateLimited(): void;
}

interface Grant {
  at: number;
  cost: number;
}

/** The earliest time ≥ from when `cost` more items fit in `grants` under `limit`. */
function earliest(grants: Grant[], limit: number, windowMs: number, cost: number, from: number) {
  const active = grants.filter((g) => g.at > from - windowMs).sort((a, b) => a.at - b.at);
  let excess = active.reduce((sum, g) => sum + g.cost, 0) + cost - limit;
  if (excess <= 0) return from;
  for (const grant of active) {
    excess -= grant.cost;
    if (excess <= 0) return Math.max(from, grant.at + windowMs);
  }
  return Number.POSITIVE_INFINITY;
}

export function createPacer(deps: { clock: Clock; timers: Timers; limits?: PaceLimits }): Pacer {
  const { clock, timers } = deps;
  const limits = deps.limits ?? PUBLIC_RPC_LIMITS;
  let overall: Grant[] = [];
  const perMethod = new Map<string, Grant[]>();
  let blockedUntil = 0 as number;

  const checkBackOff = (method: string) => {
    if (clock.now() < blockedUntil) {
      throw new RpcError("backing_off", `${method}: backing off after a 429`);
    }
  };

  const lastAt = new Map<string, number>();
  const spacing = (method: string) => limits.spacingMs?.[method] ?? 0;
  /** Items per window for a method. */
  const methodLimit = (method: string) =>
    Math.min(limits.perMethod, limits.methods?.[method] ?? limits.perMethod);
  /** The most items one request may carry: one for a spaced method. */
  const maxCost = (method: string) => (spacing(method) > 0 ? 1 : methodLimit(method));

  return {
    maxCost,
    async acquire(method, cost = 1) {
      const limit = methodLimit(method);
      const most = maxCost(method);
      if (!Number.isInteger(cost) || cost < 1 || cost > most) {
        throw new RangeError(`pace: cost ${cost} outside 1..${most}`);
      }
      checkBackOff(method);
      const now = clock.now();
      overall = overall.filter((g) => g.at > now - limits.windowMs);
      const mine = (perMethod.get(method) ?? []).filter((g) => g.at > now - limits.windowMs);
      perMethod.set(method, mine);
      // Monotone: each step moves past at least one grant, so it settles within their count.
      const last = lastAt.get(method);
      let at: number = last === undefined ? now : Math.max(now, last + spacing(method));
      for (let i = 0; i <= overall.length + mine.length; i++) {
        const next = Math.max(
          earliest(overall, limits.overall, limits.windowMs, cost, at),
          earliest(mine, limit, limits.windowMs, cost, at),
        );
        if (next === at) break;
        at = next;
      }
      if (at - now > limits.maxWaitMs) {
        throw new RpcError("paced", `${method}: request budget for this endpoint is spent`);
      }
      if (spacing(method) > 0) lastAt.set(method, at);
      const grant = { at, cost };
      overall.push(grant);
      mine.push(grant);
      if (at > now) {
        await new Promise<void>((resolve) => {
          timers.setTimeout(resolve, at - now);
        });
        checkBackOff(method);
      }
    },
    rateLimited() {
      blockedUntil = Math.max(blockedUntil, clock.now() + limits.backOffMs);
    },
  };
}
