/**
 * Live integration inventory and AdminSnapshot builder.
 * Strict security invariant: NEVER returns, logs, or serializes any secret value, key prefix,
 * or credential URL — only enum status ("configured" | "keyless" | "missing_key") and env var names.
 */
import type { CgKeyInfo, CoinGecko, PlanState } from "@upb/coingecko/types";
import type { Config, KeyedProvider } from "@upb/config/schema";
import type {
  AdminAuthStatus,
  AdminCoinGeckoKeyInfo,
  AdminIntegrationItem,
  AdminIntegrationMetrics,
  AdminPolicyRules,
  AdminSnapshot,
  AdminSystemInfo,
} from "@upb/core/contract/admin";
import type { UnixMs } from "@upb/core/model/amount";
import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import type { Rpc } from "@upb/solana/types";
import { providerAvailability } from "@upb/sources/registry";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore } from "../../apis";
import type { RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import {
  envKeysForProvider,
  PERPS_VENUE_META,
  PROVIDER_ENTRY_MAP,
  SPOT_PROVIDER_META,
} from "./catalog";
import { buildAdminFeatureItems } from "./feature-status";
import { buildInfraIntegrations } from "./infra-inventory";

export interface AdminOrderCounts {
  readonly totalOrders: number;
  readonly activeOrders: number;
}

export interface AdminSnapshotDeps {
  readonly config: Config;
  readonly runtimeConfig: RuntimeAdminConfig;
  readonly startedAt: UnixMs;
  readonly providers: ProviderRegistry;
  readonly rpc: Pick<Rpc, "counters">;
  readonly coingecko: Pick<CoinGecko, "plan" | "counters" | "keyInfo">;
  readonly orderStore?: Pick<OrderStore, "inFlight">;
  readonly getOrderCounts?: () => AdminOrderCounts;
  readonly getProviderMetrics?: (id: ProviderId) => AdminIntegrationMetrics | null;
}

function spotAuthStatus(id: ProviderId, config: Config, needsKey: boolean): AdminAuthStatus {
  if (needsKey) return "missing_key";
  const entry = PROVIDER_ENTRY_MAP.get(id);
  const cred = config.providers[id as KeyedProvider] ?? null;
  if (entry?.key === "required") return "configured";
  if (entry?.key === "optional") return cred !== null ? "configured" : "keyless";
  return "keyless";
}

function buildSpotIntegrations(
  deps: AdminSnapshotDeps,
  rules: AdminPolicyRules,
): AdminIntegrationItem[] {
  const pausedSet = new Set(rules.pausedSources);
  const availMap = new Map(
    providerAvailability(deps.config.providers).map((item) => [item.id, item]),
  );
  const registryPopulated = deps.providers.list().length > 0;
  return PROVIDER_ORDER.map((id) => {
    const meta = SPOT_PROVIDER_META[id];
    const avail = availMap.get(id);
    const needsKey = avail?.needsKey ?? false;
    const enabled = avail?.enabled ?? false;
    const paused = pausedSet.has(id);
    const wired = !registryPopulated || deps.providers.get(id) !== null;
    return {
      id,
      name: meta.name,
      category: meta.category,
      kind: meta.kind,
      authStatus: spotAuthStatus(id, deps.config, needsKey),
      active: enabled && wired && !paused && !rules.ordersPaused,
      paused,
      envKeys: envKeysForProvider(id),
      notes: meta.notes,
      metrics: deps.getProviderMetrics?.(id) ?? null,
    };
  });
}

function buildPerpsIntegrations(config: Config, rules: AdminPolicyRules): AdminIntegrationItem[] {
  const allowedSet = new Set(rules.perpsAllowedVenues);
  return PERPS_VENUE_META.map((venue) => {
    const isOrderlyOffline = venue.id === "orderly";
    const paused = isOrderlyOffline || !allowedSet.has(venue.id);
    const authStatus: AdminAuthStatus =
      venue.id === "pacifica" && config.extensions.perps.pacificaApiKey !== null
        ? "configured"
        : isOrderlyOffline
          ? "missing_key"
          : "keyless";
    return {
      id: venue.id,
      name: venue.name,
      category: "perps_venue",
      kind: venue.kind,
      authStatus,
      active: rules.perpsEnabled && !paused,
      paused,
      envKeys: [...venue.envKeys],
      notes: venue.notes,
      metrics: null,
    };
  });
}

function readOrderCounts(deps: AdminSnapshotDeps): AdminOrderCounts {
  if (deps.getOrderCounts !== undefined) return deps.getOrderCounts();
  if (deps.orderStore === undefined) return { totalOrders: 0, activeOrders: 0 };
  try {
    const active = deps.orderStore.inFlight().length;
    return { totalOrders: active, activeOrders: active };
  } catch {
    return { totalOrders: 0, activeOrders: 0 };
  }
}

function safeCount(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function readCoinGeckoKeyInfo(
  coingecko: Pick<CoinGecko, "keyInfo">,
  plan: PlanState,
): AdminCoinGeckoKeyInfo | null {
  let info: CgKeyInfo | null = null;
  try {
    info = coingecko.keyInfo?.() ?? null;
  } catch {
    return null;
  }
  if (info === null && plan.state === "resolved") {
    info = plan.keyInfo ?? null;
  }
  if (info === null) return null;
  return {
    plan:
      typeof info.plan === "string" && info.plan.trim().length > 0 ? info.plan.slice(0, 64) : null,
    rateLimitPerMin: safeCount(info.rateLimitPerMin),
    monthlyCallCredit: safeCount(info.monthlyCallCredit),
    currentTotalMonthlyCalls: safeCount(info.currentTotalMonthlyCalls),
    currentRemainingMonthlyCalls: safeCount(info.currentRemainingMonthlyCalls),
    observedAt: info.observedAt,
  };
}

export function buildAdminSnapshot(deps: AdminSnapshotDeps, now: UnixMs): AdminSnapshot {
  const rules = deps.runtimeConfig.getRules();
  const plan = deps.coingecko.plan();
  const counts = readOrderCounts(deps);
  const { stores } = deps.config.extensions;

  const system: AdminSystemInfo = {
    nodeEnv: deps.config.production ? "production" : "development",
    internalTokenConfigured: deps.config.server.internalToken !== null,
    orderStoreMode: stores.orderStorePath !== null ? "durable" : "memory",
    rateLimitStoreMode: stores.rateLimitStorePath !== null ? "durable" : "memory",
    rpcEndpointCount: 1 + (deps.config.solana.fallbackRpcUrl !== null ? 1 : 0),
    coingeckoTier: plan.state === "resolved" ? plan.profile.id : deps.config.coingecko.plan,
    coingeckoKeyInfo: readCoinGeckoKeyInfo(deps.coingecko, plan),
    totalOrders: Math.max(0, counts.totalOrders),
    activeOrders: Math.max(0, counts.activeOrders),
  };

  return {
    generatedAt: now,
    uptimeSec: Math.max(0, Math.floor((now - deps.startedAt) / 1000)),
    rules,
    defaults: deps.runtimeConfig.getDefaults(),
    overrides: deps.runtimeConfig.getOverrides(),
    integrations: [
      ...buildSpotIntegrations(deps, rules),
      ...buildPerpsIntegrations(deps.config, rules),
      ...buildInfraIntegrations(deps, rules),
    ],
    features: buildAdminFeatureItems(deps.config, rules),
    system,
    audit: deps.runtimeConfig.getAudit(),
  };
}
