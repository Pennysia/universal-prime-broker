/**
 * Prometheus text exposition format (version 0.0.4) for /internal/metrics.
 * Pure formatting over a numeric snapshot — no secrets, URLs or identities ever enter output.
 */
import type { CgCounters } from "@upb/coingecko/types";
import type { UpstreamCounters } from "@upb/solana/types";
import type { CacheStats } from "./cache";

export const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

export interface MemoryStats {
  rss: number;
  heapUsed: number;
}

export interface MetricsSnapshot {
  ready: boolean;
  draining: boolean;
  uptimeS: number;
  memory: MemoryStats;
  providers: number;
  rpc: UpstreamCounters;
  coingecko: readonly CgCounters[];
  caches: readonly CacheStats[];
}

type MetricType = "counter" | "gauge";

interface Sample {
  labels?: Readonly<Record<string, string>>;
  value: number;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function formatLabels(labels: Readonly<Record<string, string>> | undefined): string {
  if (labels === undefined) return "";
  const entries = Object.entries(labels);
  if (entries.length === 0) return "";
  return `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(",")}}`;
}

function pushFamily(
  lines: string[],
  name: string,
  help: string,
  type: MetricType,
  samples: readonly Sample[],
): void {
  const finite = samples.filter((sample) => Number.isFinite(sample.value));
  if (finite.length === 0) return;
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} ${type}`);
  for (const sample of finite) {
    lines.push(`${name}${formatLabels(sample.labels)} ${sample.value}`);
  }
}

export function formatPrometheusMetrics(snapshot: MetricsSnapshot): string {
  const lines: string[] = [];

  pushFamily(
    lines,
    "upb_ready",
    "Whether the API is ready to serve traffic (1=ready, 0=not ready).",
    "gauge",
    [{ value: snapshot.ready ? 1 : 0 }],
  );
  pushFamily(
    lines,
    "upb_draining",
    "Whether the API is draining for shutdown (1=draining, 0=active).",
    "gauge",
    [{ value: snapshot.draining ? 1 : 0 }],
  );
  pushFamily(
    lines,
    "upb_process_uptime_seconds",
    "Seconds since the API process started.",
    "gauge",
    [{ value: snapshot.uptimeS }],
  );
  pushFamily(lines, "upb_process_memory_rss_bytes", "Resident set size in bytes.", "gauge", [
    { value: snapshot.memory.rss },
  ]);
  pushFamily(lines, "upb_process_memory_heap_used_bytes", "V8 heap used in bytes.", "gauge", [
    { value: snapshot.memory.heapUsed },
  ]);
  pushFamily(lines, "upb_providers_enabled", "Number of enabled quote providers.", "gauge", [
    { value: snapshot.providers },
  ]);

  pushFamily(lines, "upb_rpc_calls_total", "Total Solana RPC calls made.", "counter", [
    { value: snapshot.rpc.calls },
  ]);
  pushFamily(lines, "upb_rpc_rate_limited_total", "Total Solana RPC 429 responses.", "counter", [
    { value: snapshot.rpc.rateLimited },
  ]);
  pushFamily(lines, "upb_rpc_errors_total", "Total Solana RPC errors.", "counter", [
    { value: snapshot.rpc.errors },
  ]);

  pushFamily(
    lines,
    "upb_coingecko_calls_total",
    "Total CoinGecko calls made per host.",
    "counter",
    snapshot.coingecko.map((c) => ({ labels: { host: c.host }, value: c.calls })),
  );
  pushFamily(
    lines,
    "upb_coingecko_rate_limited_total",
    "Total CoinGecko 429 responses per host.",
    "counter",
    snapshot.coingecko.map((c) => ({ labels: { host: c.host }, value: c.rateLimited })),
  );
  pushFamily(
    lines,
    "upb_coingecko_errors_total",
    "Total CoinGecko errors per host.",
    "counter",
    snapshot.coingecko.map((c) => ({ labels: { host: c.host }, value: c.errors })),
  );
  pushFamily(
    lines,
    "upb_coingecko_budget_minute_remaining",
    "Remaining CoinGecko per-minute request budget per host.",
    "gauge",
    snapshot.coingecko.map((c) => ({ labels: { host: c.host }, value: c.minuteRemaining })),
  );
  pushFamily(
    lines,
    "upb_coingecko_budget_day_remaining",
    "Remaining CoinGecko daily request budget per host.",
    "gauge",
    snapshot.coingecko
      .filter((c): c is CgCounters & { dayRemaining: number } => c.dayRemaining !== null)
      .map((c) => ({ labels: { host: c.host }, value: c.dayRemaining })),
  );

  pushFamily(
    lines,
    "upb_cache_entries",
    "Current number of entries in each SWR cache.",
    "gauge",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.entries })),
  );
  pushFamily(
    lines,
    "upb_cache_hits_total",
    "Total fresh hits in each SWR cache.",
    "counter",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.hits })),
  );
  pushFamily(
    lines,
    "upb_cache_stale_hits_total",
    "Total stale hits served while revalidating in each SWR cache.",
    "counter",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.staleHits })),
  );
  pushFamily(
    lines,
    "upb_cache_misses_total",
    "Total misses in each SWR cache.",
    "counter",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.misses })),
  );
  pushFamily(
    lines,
    "upb_cache_loads_total",
    "Total upstream loads started by each SWR cache.",
    "counter",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.loads })),
  );
  pushFamily(
    lines,
    "upb_cache_failures_total",
    "Total failed upstream loads in each SWR cache.",
    "counter",
    snapshot.caches.map((c) => ({ labels: { cache: c.name }, value: c.failures })),
  );

  return `${lines.join("\n")}\n`;
}
