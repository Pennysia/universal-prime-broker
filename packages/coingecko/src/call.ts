/**
 * One budgeted CoinGecko call: plan check → budget → HTTP → outcome recorded. Endpoints
 * describe a request (host, path without /onchain, query, endpoint template) and parse the
 * JSON; they never see the key, the host or the budget.
 */
import { type UnixMs, unixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";
import { type Budget, type CallOutcome, PAUSE_MS } from "./budget";
import { type HttpDeps, type HttpResult, httpJson } from "./http";
import { bucketOf, cgUrl } from "./plan";
import type { CgFailure, CgHost, CgPriority, PlanState } from "./types";

export interface CgCallRequest {
  host: CgHost;
  /** On-chain paths without the /onchain prefix. */
  path: string;
  query: Readonly<Record<string, string>>;
  /** Template for logs and source notes, e.g. "GT pool OHLCV minute". */
  endpoint: string;
}

export type CgCallResult =
  | { ok: true; json: unknown; fetchedAt: UnixMs }
  | { ok: false; reason: CgFailure; retryAt: UnixMs | null; errorCode: number | null };

export type CgCall = (request: CgCallRequest, priority: CgPriority) => Promise<CgCallResult>;

export interface CallDeps {
  plan(): PlanState;
  key: Secret | null;
  budget: Budget;
  http: HttpDeps;
  /** Counters hook (client.ts). */
  observe?(host: CgHost, result: CgCallResult): void;
}

function outcomeOf(result: HttpResult): CallOutcome {
  if (result.ok) return { kind: "ok" };
  if (result.reason === "rate_limited") {
    return { kind: "rate_limited", retryAfterMs: result.retryAfterMs };
  }
  if (result.reason === "not_found" || result.reason === "plan_error") return { kind: "answered" };
  return { kind: "failed" };
}

export function createCall(deps: CallDeps): CgCall {
  return async (request, priority) => {
    const finish = (result: CgCallResult): CgCallResult => {
      deps.observe?.(request.host, result);
      return result;
    };
    const plan = deps.plan();
    if (plan.state !== "resolved") {
      // Unknown plan: we do not know the host or header, so nothing is called.
      const reason = plan.state === "error" ? "plan_error" : "unreachable";
      return { ok: false, reason, retryAt: null, errorCode: null };
    }
    const profile = plan.profile;
    const headers: Record<string, string> = {};
    if (profile.keyHeader !== null) {
      if (deps.key === null)
        return { ok: false, reason: "plan_error", retryAt: null, errorCode: null };
      headers[profile.keyHeader] = deps.key.reveal();
    }
    const bucket = bucketOf(profile, request.host);
    const slot = await deps.budget.acquire(bucket, priority);
    if (!slot.ok) {
      return finish({ ok: false, reason: "budget", retryAt: slot.retryAt, errorCode: null });
    }
    const url = cgUrl(profile, request.host, request.path, request.query);
    const result = await httpJson(
      { url, host: request.host, endpoint: request.endpoint, headers },
      deps.http,
    );
    deps.budget.record(bucket, outcomeOf(result), slot.probeId);
    if (result.ok) return finish({ ok: true, json: result.json, fetchedAt: result.fetchedAt });
    const retryAt =
      result.reason === "rate_limited"
        ? unixMs(deps.http.clock.now() + (result.retryAfterMs ?? PAUSE_MS))
        : null;
    return finish({ ok: false, reason: result.reason, retryAt, errorCode: result.errorCode });
  };
}
