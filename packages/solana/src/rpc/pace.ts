/**
 * Per-URL pacing (design 5.2). The public endpoint allows about 100 requests per 10 s per IP
 * and 40 per method; we stay at 8/s overall and 3/s per method, counted over a 10 s window so
 * a batch of 10 items (each item counted) still fits. Background calls reserve capacity for
 * interactive swap/settler calls, and 429 back-offs can be scoped by priority/method so a
 * background 429 never trips a global kill-switch blocking live swaps.
 */
import type { Clock, TimerHandle, Timers } from "@upb/core/model/runtime";
import { RpcError } from "./transport";

export type RpcPriority = "interactive" | "background";

export interface AcquireOptions {
  /** Defaults to "interactive". Background calls yield reserved capacity to interactive calls. */
  priority?: RpcPriority;
  /** Cancelling the signal immediately clears timers and releases the reserved grant. */
  signal?: AbortSignal;
}

export interface RateLimitScope {
  method?: string;
  priority?: RpcPriority;
}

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
  /** Share of capacity (0..1) reserved for interactive calls; default 0.25. */
  interactiveReserveShare?: number;
  /** Calls fail at once for this long after a 429. */
  backOffMs: number;
  /** A call that would wait longer fails as `paced` instead. */
  maxWaitMs: number;
}

export type RpcPaceLimits = PaceLimits;

/** Default fraction of overall and per-method budget kept free for interactive traffic. */
export const INTERACTIVE_RESERVE_SHARE = 0.25;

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

/** Paid-tier RPC limits derived from a configured requests-per-second ceiling (10 s window). */
export function limitsForRps(rps: number): Readonly<PaceLimits> {
  if (!Number.isInteger(rps) || rps < 1) {
    throw new RangeError(`pace: rpcRps ${rps} must be a positive integer`);
  }
  const windowMs = PUBLIC_RPC_LIMITS.windowMs;
  const overall = Math.max(1, Math.floor((rps * windowMs) / 1_000));
  const perMethod = Math.max(1, Math.min(overall, Math.floor(overall * 0.5)));
  return Object.freeze({
    windowMs,
    overall,
    perMethod,
    backOffMs: PUBLIC_RPC_LIMITS.backOffMs,
    maxWaitMs: PUBLIC_RPC_LIMITS.maxWaitMs,
  });
}

/** The pacing limits for an RPC origin, or paid-tier limits when `rpcRps` is configured. */
export function limitsFor(origin: string, rpcRps?: number | null): Readonly<PaceLimits> {
  if (rpcRps !== undefined && rpcRps !== null) return limitsForRps(rpcRps);
  return origin === PUBLIC_MAINNET_ORIGIN ? PUBLIC_MAINNET_LIMITS : PUBLIC_RPC_LIMITS;
}

export interface Pacer {
  /** The most items of `method` one request may carry for `priority`. */
  maxCost(method: string, priority?: RpcPriority): number;
  /** Waits until `cost` more items of `method` fit; throws RpcError when it cannot. */
  acquire(method: string, cost?: number, options?: AcquireOptions): Promise<void>;
  /** Records a 429 from upstream: starts global (no scope) or scoped back-off. */
  rateLimited(scope?: RateLimitScope | string): void;
}

export type RpcPacer = Pacer;

interface Grant {
  at: number;
  cost: number;
}

/** Earliest time ≥ from when `cost` more items fit in every sliding window of `windowMs`. */
function earliest(grants: Grant[], limit: number, windowMs: number, cost: number, from: number) {
  if (cost > limit) return Number.POSITIVE_INFINITY;
  const sorted = grants.filter((g) => g.at > from - windowMs).sort((a, b) => a.at - b.at);
  for (let t = from; ; ) {
    let next = t;
    const starts = new Set(sorted.filter((g) => g.at > t - windowMs && g.at <= t).map((g) => g.at));
    starts.add(t);
    for (const start of starts) {
      const win = sorted.filter((g) => g.at >= start && g.at < start + windowMs);
      let excess = win.reduce((sum, g) => sum + g.cost, 0) + cost - limit;
      if (excess <= 0) continue;
      for (const g of win) {
        excess -= g.cost;
        if (excess <= 0) {
          next = Math.max(next, g.at + windowMs);
          break;
        }
      }
    }
    if (next <= t) return t;
    t = next;
  }
}

function backgroundCap(cap: number, reserve: number): number {
  return Math.max(1, Math.floor(cap * (1 - reserve)));
}

export function createPacer(deps: { clock: Clock; timers: Timers; limits?: PaceLimits }): Pacer {
  const { clock, timers } = deps;
  const limits = deps.limits ?? PUBLIC_RPC_LIMITS;
  const reserve = limits.interactiveReserveShare ?? INTERACTIVE_RESERVE_SHARE;
  if (!Number.isFinite(reserve) || reserve < 0 || reserve >= 1) {
    throw new RangeError(`pace: interactiveReserveShare ${reserve} must be in [0, 1)`);
  }
  let overall: Grant[] = [];
  const perMethod = new Map<string, Grant[]>();
  let globalBlockedUntil = 0 as number;
  const priorityBlockedUntil = new Map<RpcPriority, number>();
  const methodBlockedUntil = new Map<string, number>();
  const scopedBlockedUntil = new Map<string, number>();

  const checkBackOff = (method: string, priority: RpcPriority) => {
    const now = clock.now();
    const blockedUntil = Math.max(
      globalBlockedUntil,
      priorityBlockedUntil.get(priority) ?? 0,
      methodBlockedUntil.get(method) ?? 0,
      scopedBlockedUntil.get(`${priority}:${method}`) ?? 0,
    );
    if (now < blockedUntil) {
      throw new RpcError("backing_off", `${method}: backing off after a 429`);
    }
  };

  const lastAt = new Map<string, number>();
  const spacing = (method: string) => limits.spacingMs?.[method] ?? 0;
  /** Items per window for a method (full interactive budget). */
  const methodLimit = (method: string) =>
    Math.min(limits.perMethod, limits.methods?.[method] ?? limits.perMethod);
  const capsFor = (method: string, priority: RpcPriority) => {
    const baseMethod = methodLimit(method);
    if (priority === "interactive") return { overallCap: limits.overall, methodCap: baseMethod };
    return {
      overallCap: backgroundCap(limits.overall, reserve),
      methodCap: backgroundCap(baseMethod, reserve),
    };
  };
  /** The most items one request may carry: one for a spaced method. */
  const maxCost = (method: string, priority: RpcPriority = "interactive") => {
    if (spacing(method) > 0) return 1;
    const { overallCap, methodCap } = capsFor(method, priority);
    return Math.min(overallCap, methodCap);
  };

  const release = (method: string, grant: Grant) => {
    const oi = overall.indexOf(grant);
    if (oi >= 0) overall.splice(oi, 1);
    const mine = perMethod.get(method);
    if (mine !== undefined) {
      const mi = mine.indexOf(grant);
      if (mi >= 0) mine.splice(mi, 1);
      if (spacing(method) > 0 && lastAt.get(method) === grant.at) {
        let max = -1;
        for (const g of mine) if (g.at > max) max = g.at;
        if (max >= 0) lastAt.set(method, max);
        else lastAt.delete(method);
      }
    }
  };

  const raise = <K>(map: Map<K, number>, key: K, until: number) => {
    map.set(key, Math.max(map.get(key) ?? 0, until));
  };

  return {
    maxCost,
    async acquire(method, cost = 1, options = {}) {
      const priority = options.priority ?? "interactive";
      const signal = options.signal;
      const { overallCap, methodCap } = capsFor(method, priority);
      const most = maxCost(method, priority);
      if (!Number.isInteger(cost) || cost < 1 || cost > most) {
        throw new RangeError(`pace: cost ${cost} outside 1..${most}`);
      }
      if (signal?.aborted) throw new RpcError("aborted", `${method}: aborted`);
      checkBackOff(method, priority);
      const now = clock.now();
      overall = overall.filter((g) => g.at > now - limits.windowMs);
      const mine = (perMethod.get(method) ?? []).filter((g) => g.at > now - limits.windowMs);
      perMethod.set(method, mine);
      // Monotone: each step moves past at least one grant, so it settles within their count.
      const last = lastAt.get(method);
      let at: number = last === undefined ? now : Math.max(now, last + spacing(method));
      for (let i = 0; i <= overall.length + mine.length; i++) {
        const next = Math.max(
          earliest(overall, overallCap, limits.windowMs, cost, at),
          earliest(mine, methodCap, limits.windowMs, cost, at),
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
        await new Promise<void>((resolve, reject) => {
          let handle: TimerHandle | null = null;
          const onAbort = () => {
            if (handle !== null) timers.clearTimeout(handle);
            release(method, grant);
            reject(new RpcError("aborted", `${method}: aborted`));
          };
          signal?.addEventListener("abort", onAbort, { once: true });
          handle = timers.setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          }, at - now);
        });
        if (signal?.aborted) {
          release(method, grant);
          throw new RpcError("aborted", `${method}: aborted`);
        }
        try {
          checkBackOff(method, priority);
        } catch (error) {
          release(method, grant);
          throw error;
        }
      }
    },
    rateLimited(scope) {
      const until = clock.now() + limits.backOffMs;
      if (scope === undefined) {
        globalBlockedUntil = Math.max(globalBlockedUntil, until);
        return;
      }
      if (typeof scope === "string") {
        raise(methodBlockedUntil, scope, until);
        return;
      }
      if (scope.method !== undefined && scope.priority !== undefined) {
        raise(scopedBlockedUntil, `${scope.priority}:${scope.method}`, until);
      } else if (scope.method !== undefined) {
        raise(methodBlockedUntil, scope.method, until);
      } else if (scope.priority !== undefined) {
        raise(priorityBlockedUntil, scope.priority, until);
      } else {
        globalBlockedUntil = Math.max(globalBlockedUntil, until);
      }
    },
  };
}
