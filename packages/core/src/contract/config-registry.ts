/**
 * Single source of truth for admin-configurable controls (live runtime rules + boot env controls).
 * Referenced by the Admin Console (/admin/features) and verified against docs/FEATURES.md.
 */
import type { FeatureCategory } from "./feature-registry";

export type AdminConfigScope = "runtime" | "env";

export interface AdminConfigSpec {
  readonly key: string;
  readonly label: string;
  readonly scope: AdminConfigScope;
  readonly category: FeatureCategory;
  readonly defaultValue: string;
  readonly summary: string;
}

const r = (
  key: string,
  label: string,
  category: FeatureCategory,
  defaultValue: string,
  summary: string,
): AdminConfigSpec => ({ key, label, scope: "runtime", category, defaultValue, summary });

const e = (
  key: string,
  label: string,
  category: FeatureCategory,
  defaultValue: string,
  summary: string,
): AdminConfigSpec => ({ key, label, scope: "env", category, defaultValue, summary });

export const ADMIN_CONFIG_SPECS: readonly AdminConfigSpec[] = Object.freeze([
  r(
    "ordersPaused",
    "Emergency Pause All Orders",
    "spot_execution",
    "false (OPS_ORDERS_PAUSED)",
    "Immediately halts new spot swaps, limit builds, bundles, and submits.",
  ),
  r(
    "pausedSources",
    "Paused Spot Providers",
    "spot_execution",
    "[] (OPS_PAUSED_SOURCES)",
    "Disables individual spot aggregators, RFQs, or direct AMMs live.",
  ),
  r(
    "maxProtocolFeeBps",
    "Max Protocol Fee (bps)",
    "spot_execution",
    "100 (1.00%)",
    "Hard ceiling on protocol fee bps (0–100).",
  ),
  r(
    "maxSlippageBps",
    "Max Slippage Cap (bps)",
    "spot_execution",
    "1000 (10.00%)",
    "Upper bound enforced on user spot slippage (1–1000 bps).",
  ),
  r(
    "maxOrderUsd",
    "Max Single Order (USD)",
    "spot_execution",
    "Uncapped (OPS_MAX_ORDER_USD)",
    "Optional per-order USD notional limit.",
  ),
  r(
    "walletDailyUsd",
    "Wallet 24h Notional Cap (USD)",
    "spot_execution",
    "Uncapped (OPS_WALLET_DAILY_USD)",
    "Optional rolling 24-hour per-wallet USD cap.",
  ),
  r(
    "perpsEnabled",
    "Perps Trading Enabled",
    "perps_execution",
    "false (PERPS_ENABLED)",
    "Master toggle for perps execution previews and order builders.",
  ),
  r(
    "perpsAllowedVenues",
    "Allowed Perps Venues",
    "perps_execution",
    "Solana-native venues (PERPS_ALLOWED_VENUES)",
    "Allowlist of active perps venues (non-Solana venues stay paused until enabled).",
  ),
  r(
    "perpsMaxLeverage",
    "Perps Max Leverage Cap",
    "perps_execution",
    "20x (PERPS_MAX_LEVERAGE)",
    "Global ceiling on allowed perps leverage (1–500x).",
  ),
  r(
    "perpsMaxNotionalUsd",
    "Perps Max Order Notional (USD)",
    "perps_execution",
    "$100,000 (PERPS_MAX_NOTIONAL_USD)",
    "Per-order maximum notional USD cap for perps.",
  ),
  r(
    "gaslessEnabled",
    "Kora Gasless Enabled",
    "security_infra",
    "false (GASLESS_ENABLED)",
    "Enables Kora gasless fee-payer sponsorship on Solana transactions.",
  ),
  r(
    "privySponsorEnabled",
    "Privy Sponsor Enabled",
    "security_infra",
    "false (PRIVY_SPONSOR_ENABLED)",
    "Enables Privy native Solana gas sponsorship on embedded wallets.",
  ),
  r(
    "koraMaxLamports",
    "Kora Max Tx Lamports",
    "security_infra",
    "Unset (KORA_MAX_LAMPORTS)",
    "Maximum SOL lamports sponsored per single Kora transaction.",
  ),
  r(
    "koraDailyLamports",
    "Kora Daily Lamports Budget",
    "security_infra",
    "Unset (KORA_DAILY_LAMPORTS)",
    "Global UTC-daily SOL lamports budget for Kora sponsorship.",
  ),
  r(
    "koraPerWalletDailyLamports",
    "Kora Per-Wallet Daily Cap",
    "security_infra",
    "Unset (KORA_PER_WALLET_DAILY_LAMPORTS)",
    "Per-wallet UTC-daily SOL lamports cap for Kora sponsorship.",
  ),
  r(
    "verifiedTokensOnlyDefault",
    "Verified Tokens Only Default",
    "market_intelligence",
    "true",
    "Default filter state on Explore and Search token discovery.",
  ),
  r(
    "maintenanceBanner",
    "Global Maintenance Banner",
    "security_infra",
    "null (off)",
    "Optional status banner (≤ 200 chars) shown across the web app.",
  ),
  e(
    "SOLANA_RPC_URL",
    "Primary & Fallback Solana RPC",
    "security_infra",
    "Mainnet public RPC",
    "Primary RPC, optional SOLANA_RPC_FALLBACK_URL, and SOLANA_RPC_RPS ceiling.",
  ),
  e(
    "SENDER_URL",
    "Helius Sender Fast Lane",
    "spot_execution",
    "Helius SWQOS fast URL",
    "Helius Sender URL for Standard/MEV Protect landing and atomic bundles, or 'off'.",
  ),
  e(
    "SANCTUM_GATEWAY_URL",
    "Sanctum Gateway Failover",
    "security_infra",
    "Unset (off)",
    "Optional multi-rail failover endpoint (+ SANCTUM_GATEWAY_API_KEY).",
  ),
  e(
    "COINGECKO_API_KEY",
    "CoinGecko API Tier",
    "market_intelligence",
    "Unset (keyless)",
    "Demo or Analyst/Pro key (+ COINGECKO_PLAN) unlocking Pro WS and deep endpoints.",
  ),
  e(
    "GEO_BLOCKED_COUNTRIES",
    "Geoblocked Countries",
    "security_infra",
    "Unset (off)",
    "ISO-3166 alpha-2 list returning HTTP 451 on execution routes behind trusted proxies.",
  ),
  e(
    "TRUSTED_PROXY_HOPS",
    "Trusted Proxy Hops & CIDRs",
    "security_infra",
    "0 (loopback only)",
    "Controls X-Forwarded-For and country header trust (+ TRUSTED_PROXY_CIDRS).",
  ),
  e(
    "INTERNAL_TOKEN",
    "Admin Console Bearer Token",
    "security_infra",
    "Unset (503 closed)",
    "32+ char SHA-256 timing-safe token protecting /internal/admin/*.",
  ),
  e(
    "ORDER_STORE_PATH",
    "Durable Store Persistence",
    "security_infra",
    "In-memory",
    "JSONL paths for orders, admin overrides, and rate limits (RATE_LIMIT_STORE_PATH).",
  ),
  e(
    "NEXT_PUBLIC_PRIVY_APP_ID",
    "Privy Auth & Fiat Funding",
    "wallet_portfolio",
    "Unset",
    "Public Privy App ID plus NEXT_PUBLIC_CARD_TOPUP, BANK_DEPOSIT, and FUNDING_ENV.",
  ),
]);
