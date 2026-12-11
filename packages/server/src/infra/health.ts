/**
 * Liveness, readiness and internal observability routes. /healthz says the process answers.
 * /readyz says the config parsed (it did, or the process would not be up), the process is not
 * draining, and the CoinGecko plan is resolved: unresolved is 503 unavailable, a rejected key
 * 503 plan_error, draining 503 unavailable (reason: draining). Neither calls an upstream.
 * /internal/status and /internal/metrics (bearer only) expose process, budget, upstream and cache
 * stats.
 */
import type { CgCounters, CoinGecko, PlanState } from "@upb/coingecko/types";
import type { UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Rpc, UpstreamCounters } from "@upb/solana/types";
import type { AnyRoute, Route } from "../http/types";
import type { CacheStats } from "./cache";
import { formatPrometheusMetrics, type MemoryStats, PROMETHEUS_CONTENT_TYPE } from "./metrics";

export interface HealthDeps {
  startedAt: UnixMs;
  coingecko: Pick<CoinGecko, "plan" | "counters">;
  rpc: Pick<Rpc, "counters">;
  caches: () => CacheStats[];
  /** When true, /readyz immediately answers 503 unavailable (reason: draining). */
  draining?: () => boolean;
  /** Number of enabled quote providers (for /internal/status and /internal/metrics). */
  providers?: () => number;
  /** Process memory snapshot; defaults to process.memoryUsage(). */
  memory?: () => MemoryStats;
}

export type PlanSummary =
  | { state: "resolved"; id: string; badge: string; resolvedAt: number }
  | { state: "unresolved"; since: number }
  | { state: "error"; reason: string };

export interface StatusView {
  uptimeS: number;
  draining: boolean;
  memory: MemoryStats;
  providers: number;
  plan: PlanSummary;
  upstreams: { rpc: UpstreamCounters; coingecko: readonly CgCounters[] };
  caches: CacheStats[];
}

function defaultMemory(): MemoryStats {
  const { rss, heapUsed } = process.memoryUsage();
  return { rss, heapUsed };
}

/** The plan without its free-text detail (which may quote CoinGecko). */
export function planSummary(plan: PlanState): PlanSummary {
  switch (plan.state) {
    case "resolved":
      return {
        state: "resolved",
        id: plan.profile.id,
        badge: plan.profile.badge,
        resolvedAt: plan.resolvedAt,
      };
    case "unresolved":
      return { state: "unresolved", since: plan.since };
    case "error":
      return { state: "error", reason: plan.reason };
  }
}

const HEALTH_DEADLINE_MS = 2000;

export function healthRoutes(deps: HealthDeps): AnyRoute[] {
  const healthz: Route<unknown, unknown, { status: "ok" }> = {
    method: "GET",
    path: "/healthz",
    access: "public",
    limit: null,
    cache: "no-store",
    deadlineMs: HEALTH_DEADLINE_MS,
    handler: async () => ({ status: "ok" }),
  };

  const readyz: Route<unknown, unknown, { status: "ready"; plan: PlanSummary }> = {
    method: "GET",
    path: "/readyz",
    access: "public",
    limit: null,
    cache: "no-store",
    deadlineMs: HEALTH_DEADLINE_MS,
    handler: async () => {
      if (deps.draining?.() === true) {
        throw new ApiError("unavailable", "draining", { reason: "draining" });
      }
      const plan = planSummary(deps.coingecko.plan());
      if (plan.state === "error") {
        throw new ApiError("plan_error", "plan error", { plan: "error", reason: plan.reason });
      }
      if (plan.state === "unresolved") {
        throw new ApiError("unavailable", "plan unresolved", { plan: "unresolved" });
      }
      return { status: "ready", plan };
    },
  };

  const isDraining = () => deps.draining?.() === true;
  const providerCount = () => deps.providers?.() ?? 0;
  const readMemory = deps.memory ?? defaultMemory;

  const status: Route<unknown, unknown, StatusView> = {
    method: "GET",
    path: "/internal/status",
    access: "internal",
    limit: { perClient: { perMinute: 30, burst: 10 } },
    cache: "no-store",
    deadlineMs: HEALTH_DEADLINE_MS,
    handler: async (ctx) => ({
      uptimeS: Math.max(0, Math.floor((ctx.now - deps.startedAt) / 1000)),
      draining: isDraining(),
      memory: readMemory(),
      providers: providerCount(),
      plan: planSummary(deps.coingecko.plan()),
      upstreams: { rpc: deps.rpc.counters(), coingecko: deps.coingecko.counters() },
      caches: deps.caches(),
    }),
  };

  const metrics: Route<unknown, unknown, Response> = {
    method: "GET",
    path: "/internal/metrics",
    access: "internal",
    limit: { perClient: { perMinute: 30, burst: 10 } },
    cache: "no-store",
    deadlineMs: HEALTH_DEADLINE_MS,
    handler: async (ctx) => {
      const draining = isDraining();
      const plan = deps.coingecko.plan();
      const body = formatPrometheusMetrics({
        ready: !draining && plan.state === "resolved",
        draining,
        uptimeS: Math.max(0, Math.floor((ctx.now - deps.startedAt) / 1000)),
        memory: readMemory(),
        providers: providerCount(),
        rpc: deps.rpc.counters(),
        coingecko: deps.coingecko.counters(),
        caches: deps.caches(),
      });
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": PROMETHEUS_CONTENT_TYPE,
          "cache-control": "no-store",
        },
      });
    },
  };

  return [healthz, readyz, status, metrics];
}
