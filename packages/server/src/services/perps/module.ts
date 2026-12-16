/**
 * Live Perps policy bridge: derives PerpsGuardrailConfig dynamically from RuntimeAdminConfig
 * so operator changes to perpsEnabled, perpsAllowedVenues, perpsMaxLeverage, and
 * perpsMaxNotionalUsd take effect immediately across preview and order-build routes.
 */
import type { AdminPolicyRules } from "@upb/core/contract/admin";
import type { RuntimeAdminConfig } from "../../infra/ops/runtime-config";
import { ALL_PERPS_VENUES, type PerpsGuardrailConfig, type PerpsVenueId } from "./types";

/** Default platform leverage cap: null delegates leverage limits to each venue's own market rules. */
export const DEFAULT_PERPS_MAX_LEVERAGE: number | null = null;
export const DEFAULT_PERPS_MAX_NOTIONAL_USD = 100_000;

const VALID_PERPS_VENUES: ReadonlySet<string> = new Set<PerpsVenueId>(ALL_PERPS_VENUES);

/** Static guardrail config or live getter evaluated on every request. */
export type PerpsConfigSource = PerpsGuardrailConfig | (() => PerpsGuardrailConfig);

export function resolvePerpsConfig(source: PerpsConfigSource): PerpsGuardrailConfig {
  return typeof source === "function" ? source() : source;
}

/**
 * Converts live AdminPolicyRules into a PerpsGuardrailConfig.
 * Fails closed: an empty `perpsAllowedVenues` array yields zero allowed venues (never falls back
 * to all venues), and unknown venue ids are ignored.
 */
export function perpsConfigFromRules(
  rules: Pick<
    AdminPolicyRules,
    "perpsEnabled" | "perpsAllowedVenues" | "perpsMaxLeverage" | "perpsMaxNotionalUsd"
  > & { readonly ordersPaused?: boolean },
): PerpsGuardrailConfig {
  const allowedVenues = rules.perpsAllowedVenues.filter((v): v is PerpsVenueId =>
    VALID_PERPS_VENUES.has(v),
  );
  return {
    perpsEnabled: rules.perpsEnabled,
    ...(rules.ordersPaused === true ? { ordersPaused: true } : {}),
    allowedVenues,
    maxLeverage: rules.perpsMaxLeverage ?? DEFAULT_PERPS_MAX_LEVERAGE,
    maxNotionalUsd: rules.perpsMaxNotionalUsd ?? DEFAULT_PERPS_MAX_NOTIONAL_USD,
  };
}

/** Returns a live getter for PerpsRouteDeps / PerpsOrderRoutesDeps backed by RuntimeAdminConfig. */
export function createPerpsConfigGetter(
  runtimeConfig: Pick<RuntimeAdminConfig, "getRules">,
): () => PerpsGuardrailConfig {
  return () => perpsConfigFromRules(runtimeConfig.getRules());
}

/**
 * Live getter-backed PerpsGuardrailConfig object for callers expecting a plain config shape.
 * Reading any property reflects the latest RuntimeAdminConfig state immediately.
 */
export function createLivePerpsConfig(
  runtimeConfig: Pick<RuntimeAdminConfig, "getRules">,
): PerpsGuardrailConfig {
  return {
    get perpsEnabled() {
      return perpsConfigFromRules(runtimeConfig.getRules()).perpsEnabled;
    },
    get ordersPaused() {
      return runtimeConfig.getRules().ordersPaused;
    },
    get allowedVenues() {
      return perpsConfigFromRules(runtimeConfig.getRules()).allowedVenues;
    },
    get maxLeverage() {
      return perpsConfigFromRules(runtimeConfig.getRules()).maxLeverage;
    },
    get maxNotionalUsd() {
      return perpsConfigFromRules(runtimeConfig.getRules()).maxNotionalUsd;
    },
  };
}
