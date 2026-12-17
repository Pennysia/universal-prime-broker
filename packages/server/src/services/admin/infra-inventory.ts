/**
 * Infrastructure & data integration inventory for the Admin Console snapshot.
 * Strictly emits enum status ("configured" | "keyless" | "missing_key") and env variable names;
 * never returns or logs any secret value, key prefix, or credential URL.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import type { Config } from "@upb/config/schema";
import type {
  AdminAuthStatus,
  AdminIntegrationItem,
  AdminIntegrationMetrics,
  AdminPolicyRules,
} from "@upb/core/contract/admin";
import type { Rpc } from "@upb/solana/types";

export interface InfraInventoryDeps {
  readonly config: Config;
  readonly rpc: Pick<Rpc, "counters">;
  readonly coingecko: Pick<CoinGecko, "plan" | "counters">;
}

interface InfraSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly authStatus: AdminAuthStatus;
  readonly active: boolean;
  readonly paused?: boolean;
  readonly envKeys: string[];
  readonly notes: string;
  readonly metrics?: AdminIntegrationMetrics | null;
}

const KORA_ENV_KEYS = [
  "GASLESS_ENABLED",
  "KORA_URL",
  "KORA_API_KEY",
  "KORA_FEE_PAYER_ADDRESS",
  "KORA_FEE_PAYMENT_OWNER",
  "KORA_MAX_FEE_RAW",
  "KORA_MAX_LAMPORTS",
  "KORA_DAILY_LAMPORTS",
  "KORA_PER_WALLET_DAILY_LAMPORTS",
] as const;

const toInfraItem = (spec: InfraSpec): AdminIntegrationItem => ({
  id: spec.id,
  name: spec.name,
  category: "infrastructure",
  kind: spec.kind,
  authStatus: spec.authStatus,
  active: spec.active,
  paused: spec.paused ?? false,
  envKeys: spec.envKeys,
  notes: spec.notes,
  metrics: spec.metrics ?? null,
});

export function buildInfraIntegrations(
  deps: InfraInventoryDeps,
  rules: AdminPolicyRules,
): AdminIntegrationItem[] {
  const { config, rpc, coingecko } = deps;
  const { gasless, intents, launchpad, alerts, stores } = config.extensions;
  const rpcCounters = rpc.counters();
  const rpcEndpoints = 1 + (config.solana.fallbackRpcUrl !== null ? 1 : 0);
  const rpcRpsNote = config.solana.rpcRps !== null ? ` (${config.solana.rpcRps} RPS cap)` : "";

  const cgPlan = coingecko.plan();
  const cgCounters = coingecko.counters();
  const cgCalls = cgCounters.reduce((sum, c) => sum + c.calls, 0);
  const cgErrors = cgCounters.reduce((sum, c) => sum + c.errors + c.rateLimited, 0);
  const cgTier = cgPlan.state === "resolved" ? cgPlan.profile.id : config.coingecko.plan;

  const privyReady =
    gasless.privyAppId !== null &&
    gasless.privyAppSecret !== null &&
    gasless.privyFeePayerAddress !== null;
  const koraReady = gasless.koraUrl !== null && gasless.feePayerAddress !== null;
  const vapidReady =
    alerts.vapidPublicKey !== null &&
    alerts.vapidPrivateKey !== null &&
    alerts.vapidSubject !== null;
  const senderOn = config.solana.senderUrl !== null;

  const specs: InfraSpec[] = [
    {
      id: "solana_rpc",
      name: "Solana RPC",
      kind: "rpc",
      authStatus: "configured",
      active: true,
      envKeys: ["SOLANA_RPC_URL", "SOLANA_RPC_FALLBACK_URL", "SOLANA_RPC_RPS"],
      notes: `${rpcEndpoints} RPC endpoint${rpcEndpoints > 1 ? "s" : ""} configured${rpcRpsNote}`,
      metrics: {
        ok: Math.max(0, rpcCounters.calls - rpcCounters.errors),
        errors: rpcCounters.errors,
        avgMs: null,
      },
    },
    {
      id: "helius_sender",
      name: "Helius Sender",
      kind: "tx_sender",
      authStatus: senderOn ? "configured" : "missing_key",
      active: senderOn,
      envKeys: ["SENDER_URL"],
      notes: senderOn
        ? "SWQOS & Sender Max (MEV Protect) transaction relay enabled"
        : "Disabled — falling back to primary RPC",
    },
    {
      id: "sanctum_gateway",
      name: "Sanctum Gateway",
      kind: "tx_sender",
      authStatus: config.solana.sanctumGatewayUrl != null ? "configured" : "keyless",
      active: config.solana.sanctumGatewayUrl != null,
      envKeys: ["SANCTUM_GATEWAY_URL", "SANCTUM_GATEWAY_API_KEY"],
      notes:
        config.solana.sanctumGatewayUrl != null
          ? "Multi-rail RPC + SWQOS + Jito failover active"
          : "Optional failover — unset (Helius Sender + RPC handle landing)",
    },
    {
      id: "coingecko",
      name: "CoinGecko API",
      kind: "market_data",
      authStatus: config.coingecko.key !== null ? "configured" : "keyless",
      active: cgPlan.state === "resolved",
      envKeys: ["COINGECKO_API_KEY", "COINGECKO_PLAN"],
      notes: `Plan tier: ${cgTier} (${cgPlan.state}); in-memory cache only`,
      metrics: { ok: Math.max(0, cgCalls - cgErrors), errors: cgErrors, avgMs: null },
    },
    {
      id: "privy_sponsor",
      name: "Privy Gasless Sponsor",
      kind: "gasless_sponsor",
      authStatus: privyReady ? "configured" : "missing_key",
      active: rules.gaslessEnabled && rules.privySponsorEnabled && privyReady,
      paused: !rules.gaslessEnabled || !rules.privySponsorEnabled,
      envKeys: [
        "PRIVY_SPONSOR_ENABLED",
        "PRIVY_APP_ID",
        "PRIVY_APP_SECRET",
        "PRIVY_FEE_PAYER_ADDRESS",
      ],
      notes: "Server-side gas sponsorship via Privy wallet API",
    },
    {
      id: "kora_paymaster",
      name: "Kora Gasless Paymaster",
      kind: "gasless_paymaster",
      authStatus: koraReady ? "configured" : "missing_key",
      active: rules.gaslessEnabled && koraReady,
      paused: !rules.gaslessEnabled,
      envKeys: [...KORA_ENV_KEYS],
      notes: "SPL-token fee paymaster via Kora RPC",
    },
    {
      id: "mayan_intents",
      name: "Mayan Cross-Chain Intents",
      kind: "cross_chain_intent",
      authStatus: intents.mayanApiKey !== null ? "configured" : "keyless",
      active: true,
      envKeys: ["MAYAN_API_KEY"],
      notes: "Cross-chain intent solver quotes (keyless with optional API key)",
    },
    {
      id: "tokens_xyz",
      name: "Tokens.xyz Launchpad",
      kind: "launchpad_feed",
      authStatus: launchpad.tokensXyzApiKey !== null ? "configured" : "keyless",
      active: true,
      envKeys: ["TOKENS_XYZ_API_KEY"],
      notes: "New token launch feed enrichment",
    },
    {
      id: "web_push_vapid",
      name: "Web Push Alerts (VAPID)",
      kind: "notifications",
      authStatus: vapidReady ? "configured" : "missing_key",
      active: vapidReady,
      envKeys: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
      notes: vapidReady ? "Web Push VAPID notifications configured" : "VAPID keys not configured",
    },
    {
      id: "order_store",
      name: "Durable Order Store",
      kind: "persistence",
      authStatus: stores.orderStorePath !== null ? "configured" : "keyless",
      active: true,
      envKeys: ["ORDER_STORE_PATH"],
      notes:
        stores.orderStorePath !== null ? "Durable file-backed order store" : "In-memory (24h TTL)",
    },
    {
      id: "rate_limit_store",
      name: "Durable Rate-Limit Store",
      kind: "persistence",
      authStatus: stores.rateLimitStorePath !== null ? "configured" : "keyless",
      active: true,
      envKeys: ["RATE_LIMIT_STORE_PATH"],
      notes:
        stores.rateLimitStorePath !== null ? "Durable file-backed rate-limit store" : "In-memory",
    },
  ];
  return specs.map(toInfraItem);
}
