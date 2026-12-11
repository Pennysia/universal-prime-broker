import { describe, expect, it } from "vitest";
import { formatPrometheusMetrics, type MetricsSnapshot, PROMETHEUS_CONTENT_TYPE } from "./metrics";

function sampleSnapshot(overrides: Partial<MetricsSnapshot> = {}): MetricsSnapshot {
  return {
    ready: true,
    draining: false,
    uptimeS: 120,
    memory: { rss: 64_000_000, heapUsed: 32_000_000 },
    providers: 4,
    rpc: { calls: 15, rateLimited: 2, errors: 1 },
    coingecko: [
      {
        host: "coins",
        calls: 10,
        rateLimited: 1,
        errors: 0,
        minuteRemaining: 4,
        dayRemaining: 950,
      },
      {
        host: "onchain",
        calls: 5,
        rateLimited: 0,
        errors: 2,
        minuteRemaining: 3,
        dayRemaining: null,
      },
    ],
    caches: [
      { name: "prices", entries: 3, hits: 12, staleHits: 2, misses: 4, loads: 4, failures: 1 },
    ],
    ...overrides,
  };
}

describe("formatPrometheusMetrics", () => {
  it("exposes standard Prometheus 0.0.4 content type", () => {
    expect(PROMETHEUS_CONTENT_TYPE).toBe("text/plain; version=0.0.4; charset=utf-8");
  });

  it("formats readiness, uptime, memory, providers, RPC, CoinGecko and cache metrics", () => {
    const out = formatPrometheusMetrics(sampleSnapshot());
    expect(out.endsWith("\n")).toBe(true);
    const lines = out.trimEnd().split("\n");
    expect(lines).toContain("# TYPE upb_ready gauge");
    expect(lines).toContain("upb_ready 1");
    expect(lines).toContain("upb_draining 0");
    expect(lines).toContain("upb_process_uptime_seconds 120");
    expect(lines).toContain("upb_process_memory_rss_bytes 64000000");
    expect(lines).toContain("upb_process_memory_heap_used_bytes 32000000");
    expect(lines).toContain("upb_providers_enabled 4");
    expect(lines).toContain("upb_rpc_calls_total 15");
    expect(lines).toContain("upb_rpc_rate_limited_total 2");
    expect(lines).toContain("upb_rpc_errors_total 1");
    expect(lines).toContain('upb_coingecko_calls_total{host="coins"} 10');
    expect(lines).toContain('upb_coingecko_calls_total{host="onchain"} 5');
    expect(lines).toContain('upb_coingecko_rate_limited_total{host="coins"} 1');
    expect(lines).toContain('upb_coingecko_errors_total{host="onchain"} 2');
    expect(lines).toContain('upb_coingecko_budget_minute_remaining{host="coins"} 4');
    expect(lines).toContain('upb_coingecko_budget_minute_remaining{host="onchain"} 3');
    expect(lines).toContain('upb_coingecko_budget_day_remaining{host="coins"} 950');
    expect(out).not.toContain('upb_coingecko_budget_day_remaining{host="onchain"}');
    expect(lines).toContain('upb_cache_entries{cache="prices"} 3');
    expect(lines).toContain('upb_cache_hits_total{cache="prices"} 12');
    expect(lines).toContain('upb_cache_stale_hits_total{cache="prices"} 2');
    expect(lines).toContain('upb_cache_misses_total{cache="prices"} 4');
    expect(lines).toContain('upb_cache_loads_total{cache="prices"} 4');
    expect(lines).toContain('upb_cache_failures_total{cache="prices"} 1');
  });

  it("emits each # HELP and # TYPE header once per metric family", () => {
    const out = formatPrometheusMetrics(sampleSnapshot());
    const helpHeaders = out
      .split("\n")
      .filter((line) => line.startsWith("# HELP "))
      .map((line) => line.split(" ")[2]);
    const typeHeaders = out
      .split("\n")
      .filter((line) => line.startsWith("# TYPE "))
      .map((line) => line.split(" ")[2]);
    expect(new Set(helpHeaders).size).toBe(helpHeaders.length);
    expect(new Set(typeHeaders).size).toBe(typeHeaders.length);
    expect(helpHeaders).toEqual(typeHeaders);
  });

  it("reports ready=0 and draining=1 when draining", () => {
    const out = formatPrometheusMetrics(sampleSnapshot({ ready: false, draining: true }));
    expect(out).toContain("upb_ready 0\n");
    expect(out).toContain("upb_draining 1\n");
  });

  it("omits optional labeled families when empty or dayRemaining is null", () => {
    const out = formatPrometheusMetrics(
      sampleSnapshot({
        coingecko: [
          {
            host: "coins",
            calls: 1,
            rateLimited: 0,
            errors: 0,
            minuteRemaining: 4,
            dayRemaining: null,
          },
        ],
        caches: [],
      }),
    );
    expect(out).not.toContain("upb_coingecko_budget_day_remaining");
    expect(out).not.toContain("upb_cache_entries");
  });

  it("escapes quotes, backslashes and newlines in label values and skips non-finite values", () => {
    const out = formatPrometheusMetrics(
      sampleSnapshot({
        uptimeS: Number.NaN,
        caches: [
          {
            name: 'bad\\"line\nname',
            entries: 1,
            hits: Number.POSITIVE_INFINITY,
            staleHits: 0,
            misses: 0,
            loads: 0,
            failures: 0,
          },
        ],
      }),
    );
    expect(out).not.toContain("upb_process_uptime_seconds");
    expect(out).not.toContain("upb_cache_hits_total");
    expect(out).toContain('upb_cache_entries{cache="bad\\\\\\"line\\nname"} 1');
  });
});
