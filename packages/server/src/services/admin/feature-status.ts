/**
 * Evaluates live operational status for every entry in PLATFORM_FEATURES from Config
 * and live RuntimeAdminConfig. Never reads or exposes secret values.
 */
import type { Config } from "@upb/config/schema";
import type { AdminPolicyRules } from "@upb/core/contract/admin";
import {
  type AdminFeatureItem,
  type FeatureLiveStatus,
  PLATFORM_FEATURES,
  type PlatformFeatureSpec,
} from "@upb/core/contract/feature-registry";

function evaluateFeature(
  spec: PlatformFeatureSpec,
  config: Config,
  rules: AdminPolicyRules,
): { status: FeatureLiveStatus; detail: string } {
  switch (spec.id) {
    case "spot_best_price":
      return rules.ordersPaused
        ? { status: "disabled", detail: "Paused via emergency kill-switch" }
        : {
            status: "live",
            detail: `${rules.pausedSources.length} paused · max slippage ${(rules.maxSlippageBps / 100).toFixed(2)}%`,
          };
    case "helius_execution_lanes":
      if (rules.ordersPaused) return { status: "disabled", detail: "Orders paused" };
      return config.solana.senderUrl !== null
        ? { status: "live", detail: "Standard SWQOS + MEV Protect Sender Max active" }
        : { status: "optional", detail: "SENDER_URL=off (RPC-only landing)" };
    case "spot_limit_orders":
    case "spot_recurring_dca":
    case "spot_smart_fill":
      return rules.ordersPaused
        ? { status: "disabled", detail: "Paused via emergency kill-switch" }
        : { status: "live", detail: "Active for connected wallets" };
    case "atomic_bundles":
      if (rules.ordersPaused) return { status: "disabled", detail: "Orders paused" };
      return config.solana.senderUrl !== null
        ? { status: "live", detail: "Helius sendBundle ready (2–5 legs)" }
        : { status: "optional", detail: "Sequential RPC fallback (SENDER_URL=off)" };
    case "perps_execution":
    case "perps_limit_tpsl":
    case "cross_venue_arb_ticket":
      return rules.perpsEnabled
        ? {
            status: "live",
            detail: `${rules.perpsAllowedVenues.length} venues allowed · ${rules.perpsMaxLeverage ?? "venue"}x cap`,
          }
        : { status: "disabled", detail: "PERPS_ENABLED is false" };
    case "unified_l2_orderbook":
      return {
        status: "live",
        detail: `${rules.perpsAllowedVenues.length} venues active in stream`,
      };
    case "coingecko_intelligence":
    case "execution_report":
      return config.coingecko.key !== null
        ? { status: "live", detail: `Keyed CoinGecko (${config.coingecko.plan})` }
        : { status: "live", detail: "Keyless CoinGecko / GeckoTerminal" };
    case "privy_embedded_wallet":
      return config.extensions.gasless.privyAppId !== null
        ? { status: "live", detail: "Privy server app configured" }
        : { status: "optional", detail: "Client-side Privy / public mode" };
    case "perps_risk_desk":
      return rules.perpsEnabled || !rules.ordersPaused
        ? { status: "live", detail: "Positions, Liq Health & open orders live" }
        : { status: "disabled", detail: "Orders and perps paused" };
    case "prime_financing_kamino":
      return { status: "live", detail: "Keyless Kamino Main Market live" };
    case "cross_chain_bridge_deposit":
      return config.providers.relay !== null
        ? { status: "live", detail: "4 solvers + Relay deposit address active" }
        : { status: "optional", detail: "4-solver quotes live (RELAY_API_KEY unset)" };
    case "price_alerts_push":
      return config.extensions.alerts.vapidPublicKey !== null
        ? { status: "live", detail: "VAPID Web Push configured" }
        : { status: "optional", detail: "VAPID keys unset (in-app only)" };
    case "gasless_sponsorship": {
      const koraOn = rules.gaslessEnabled && config.extensions.gasless.koraUrl !== null;
      const privyOn = rules.privySponsorEnabled && config.extensions.gasless.privyAppId !== null;
      if (koraOn && privyOn) return { status: "live", detail: "Privy + Kora active" };
      if (privyOn) return { status: "live", detail: "Privy native sponsor active" };
      if (koraOn) return { status: "live", detail: "Kora paymaster active" };
      return { status: "optional", detail: "Disabled (user pays SOL gas)" };
    }
    case "sanctum_gateway_failover":
      return config.solana.sanctumGatewayUrl !== null
        ? { status: "live", detail: "Multi-rail failover armed" }
        : { status: "optional", detail: "SANCTUM_GATEWAY_URL unset" };
    case "tx_security_core":
      return {
        status: "live",
        detail:
          config.server.geoBlockedCountries.length > 0
            ? `Lighthouse + CSP + ${config.server.geoBlockedCountries.length} geoblocked`
            : "Lighthouse + exact-bytes + nonce CSP active",
      };
    default:
      return { status: "live", detail: "Active" };
  }
}

export function buildAdminFeatureItems(
  config: Config,
  rules: AdminPolicyRules,
): AdminFeatureItem[] {
  return PLATFORM_FEATURES.map((spec) => {
    const evaluated = evaluateFeature(spec, config, rules);
    return {
      ...spec,
      controlledBy: [...spec.controlledBy],
      status: evaluated.status,
      detail: evaluated.detail,
    };
  });
}
