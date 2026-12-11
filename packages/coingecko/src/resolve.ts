/**
 * Plan resolution (design 4.2, H16). No key: keyless, no probe. A key: one probe on the host
 * COINGECKO_PLAN names (auto tries the pro host's /key, then the demo host's /ping). A network
 * failure leaves the plan unresolved and retries in the background; a key on the wrong host
 * or a rejected key stops the boot with the fix in the message.
 */
import { unixMs } from "@upb/core/model/amount";
import type { PlanId } from "@upb/core/model/report";
import type { Secret, TimerHandle } from "@upb/core/model/runtime";
import { type HttpDeps, type HttpResult, httpJson } from "./http";
import { HOSTS, planProfile } from "./plan";
import type { PlanState } from "./types";

export const RETRY_FIRST_MS = 30_000;
export const RETRY_MAX_MS = 5 * 60_000;

export interface PlanSetting {
  key: Secret | null;
  plan: "auto" | "demo" | "pro";
}

const DEMO_KEY_ON_PRO = 10011;
const PRO_KEY_ON_DEMO = 10010;

type Probe = "pro" | "demo";

function probe(which: Probe, key: Secret, deps: HttpDeps): Promise<HttpResult> {
  const pro = which === "pro";
  return httpJson(
    {
      url: new URL(pro ? `${HOSTS.pro}/key` : `${HOSTS.coins}/ping`),
      host: "coins",
      endpoint: pro ? "CG key" : "CG ping",
      headers: { [pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"]: key.reveal() },
    },
    deps,
  );
}

const FIX = {
  toDemo: "COINGECKO_API_KEY is a Demo key: set COINGECKO_PLAN=demo (or auto)",
  toPro: "COINGECKO_API_KEY is a paid key: set COINGECKO_PLAN=pro (or auto)",
  rejected: "COINGECKO_API_KEY was rejected: check the key, or leave it empty to run keyless",
};

/** One resolution attempt; never throws. */
export async function probePlan(setting: PlanSetting, deps: HttpDeps): Promise<PlanState> {
  const now = deps.clock.now();
  const resolved = (id: PlanId): PlanState => ({
    state: "resolved",
    profile: planProfile(id),
    resolvedAt: unixMs(deps.clock.now()),
  });
  const unresolved: PlanState = { state: "unresolved", since: now };
  const rejected: PlanState = { state: "error", reason: "key_rejected", detail: FIX.rejected };
  if (setting.key === null) return resolved("keyless");

  if (setting.plan === "pro" || setting.plan === "auto") {
    const pro = await probe("pro", setting.key, deps);
    if (pro.ok) return resolved("analyst");
    if (pro.reason !== "plan_error") return unresolved;
    if (setting.plan === "pro") {
      return pro.errorCode === DEMO_KEY_ON_PRO
        ? { state: "error", reason: "wrong_host", detail: FIX.toDemo }
        : rejected;
    }
  }
  const demo = await probe("demo", setting.key, deps);
  if (demo.ok) return resolved("demo");
  if (demo.reason !== "plan_error") return unresolved;
  if (setting.plan === "demo" && demo.errorCode === PRO_KEY_ON_DEMO) {
    return { state: "error", reason: "wrong_host", detail: FIX.toPro };
  }
  return rejected;
}

export interface PlanResolver {
  state(): PlanState;
  /** Resolves once; throws (a boot error naming the fix) on a wrong host or rejected key. */
  start(): Promise<void>;
  stop(): void;
}

export function createPlanResolver(setting: PlanSetting, deps: HttpDeps): PlanResolver {
  let current: PlanState = { state: "unresolved", since: deps.clock.now() };
  let timer: TimerHandle | null = null;
  let delay = RETRY_FIRST_MS;
  let stopped = false;

  const settle = (next: PlanState) => {
    current = next;
    if (next.state === "resolved") {
      deps.log.info("plan.resolved", { plan: next.profile.id });
    } else if (next.state === "error") {
      deps.log.error("plan.error", { reason: next.reason });
    } else {
      deps.log.warn("plan.unresolved", { retryInMs: delay });
    }
  };

  const unresolvedState = (): PlanState => ({
    state: "unresolved",
    since: current.state === "unresolved" ? current.since : deps.clock.now(),
  });

  const retry = () => {
    if (stopped || timer !== null) return;
    timer = deps.timers.setTimeout(() => {
      timer = null;
      void probePlan(setting, deps)
        .catch(() => unresolvedState())
        .then((next) => {
          if (stopped) return;
          const resolved = next.state === "unresolved" ? unresolvedState() : next;
          if (resolved.state === "resolved") {
            delay = RETRY_FIRST_MS;
            settle(resolved);
            return;
          }
          delay = Math.min(delay * 2, RETRY_MAX_MS);
          settle(resolved);
          if (resolved.state === "unresolved") retry();
        });
    }, delay);
  };

  return {
    state: () => current,
    async start() {
      stopped = false;
      delay = RETRY_FIRST_MS;
      const next = await probePlan(setting, deps).catch(() => unresolvedState());
      if (stopped) return;
      const resolved = next.state === "unresolved" ? unresolvedState() : next;
      settle(resolved);
      if (resolved.state === "error") throw new Error(`coingecko plan: ${resolved.detail}`);
      if (resolved.state === "unresolved") retry();
    },
    stop() {
      stopped = true;
      if (timer !== null) deps.timers.clearTimeout(timer);
      timer = null;
    },
  };
}
