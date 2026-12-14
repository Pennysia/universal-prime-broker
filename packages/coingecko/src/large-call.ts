/**
 * Large-body CoinGecko GET helper (up to 10 MiB) for endpoints like `/coins/list?include_platform=true`
 * that exceed `http.ts`'s default 2 MiB safety cap, while still enforcing plan resolution and budget.
 */
import { unixMs } from "@upb/core/model/amount";
import type { Clock, FetchFn, Secret, Timers } from "@upb/core/model/runtime";
import type { Budget } from "./budget";
import type { CgCall } from "./call";
import { bucketOf, cgUrl } from "./plan";
import type { PlanProfile } from "./types";

export interface LargeCallDeps {
  readonly profile: () => PlanProfile | null;
  readonly key: Secret | null;
  readonly budget: Budget;
  readonly fetch: FetchFn;
  readonly clock: Clock;
  readonly timers: Timers;
}

export function createLargeCall(deps: LargeCallDeps): CgCall {
  return async (req, priority) => {
    const p = deps.profile();
    if (p === null) return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
    const slot = await deps.budget.acquire(bucketOf(p, req.host), priority);
    if (!slot.ok) return { ok: false, reason: "budget", retryAt: slot.retryAt, errorCode: null };
    const headers: Record<string, string> = { accept: "application/json" };
    if (p.keyHeader !== null) {
      if (deps.key === null)
        return { ok: false, reason: "plan_error", retryAt: null, errorCode: null };
      headers[p.keyHeader] = deps.key.reveal();
    }
    const url = cgUrl(p, req.host, req.path, req.query);
    const controller = new AbortController();
    const timer = deps.timers.setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await deps.fetch(url, {
        method: "GET",
        headers,
        redirect: "error",
        signal: controller.signal,
      });
      if (res.status === 429) {
        deps.budget.record(
          bucketOf(p, req.host),
          { kind: "rate_limited", retryAfterMs: null },
          slot.probeId,
        );
        return {
          ok: false,
          reason: "rate_limited",
          retryAt: unixMs(deps.clock.now() + 60_000),
          errorCode: null,
        };
      }
      if (!res.ok) {
        deps.budget.record(bucketOf(p, req.host), { kind: "failed" }, slot.probeId);
        return {
          ok: false,
          reason: res.status === 401 || res.status === 403 ? "plan_error" : "unreachable",
          retryAt: null,
          errorCode: null,
        };
      }
      const text = await res.text();
      if (text.length > 10 * 1024 * 1024) {
        deps.budget.record(bucketOf(p, req.host), { kind: "failed" }, slot.probeId);
        return { ok: false, reason: "bad_response", retryAt: null, errorCode: null };
      }
      const json: unknown = JSON.parse(text);
      deps.budget.record(bucketOf(p, req.host), { kind: "ok" }, slot.probeId);
      return { ok: true, json, fetchedAt: deps.clock.now() };
    } catch {
      deps.budget.record(bucketOf(p, req.host), { kind: "failed" }, slot.probeId);
      return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
    } finally {
      deps.timers.clearTimeout(timer);
    }
  };
}
