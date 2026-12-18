/**
 * Single source of truth for shipped platform features and their live status schema.
 * Shared by the Admin Console (/admin/features), server snapshot evaluator, and docs/FEATURES.md sync tests.
 */
import * as v from "valibot";
import { picklistOf, text, type WireSchema } from "./primitives";

export type FeatureCategory =
  | "spot_execution"
  | "perps_execution"
  | "market_intelligence"
  | "wallet_portfolio"
  | "security_infra";

export type ControlOwner = "user" | "admin" | "both" | "system";
export type FeatureLiveStatus = "live" | "disabled" | "optional";

export interface PlatformFeatureSpec {
  readonly id: string;
  readonly name: string;
  readonly category: FeatureCategory;
  readonly surface: string;
  readonly owner: ControlOwner;
  readonly controlledBy: readonly string[];
  readonly summary: string;
}

export interface AdminFeatureItem {
  id: string;
  name: string;
  category: FeatureCategory;
  surface: string;
  owner: ControlOwner;
  controlledBy: string[];
  summary: string;
  status: FeatureLiveStatus;
  detail: string;
}

export const PLATFORM_FEATURES: readonly PlatformFeatureSpec[] = Object.freeze([
  {
    id: "spot_best_price",
    name: "Spot Best-Price Aggregation",
    category: "spot_execution",
    surface: "/t/[symbol]",
    owner: "both",
    controlledBy: ["ordersPaused", "pausedSources", "maxSlippageBps", "maxProtocolFeeBps"],
    summary: "Quotes 43 Solana spot venues (aggregators, RFQs, direct AMMs) ranked net of fees.",
  },
  {
    id: "helius_execution_lanes",
    name: "Execution Lanes & Dynamic Priority Fees",
    category: "spot_execution",
    surface: "/t/[symbol]",
    owner: "both",
    controlledBy: ["SENDER_URL", "ordersPaused"],
    summary:
      "Standard (SWQOS) vs MEV Protect (Helius Sender Max) with live getPriorityFeeEstimate.",
  },
  {
    id: "spot_limit_orders",
    name: "Non-Custodial Spot Limit Orders",
    category: "spot_execution",
    surface: "/t/[symbol], /profile",
    owner: "both",
    controlledBy: ["ordersPaused"],
    summary:
      "Target-price Solana limit orders via Jupiter Trigger v1 with exact-bytes verification.",
  },
  {
    id: "spot_recurring_dca",
    name: "Non-Custodial Recurring DCA",
    category: "spot_execution",
    surface: "/t/[symbol], /profile",
    owner: "both",
    controlledBy: ["ordersPaused"],
    summary:
      "Automated time-based Solana DCA schedules via Jupiter Recurring v1 with exact-bytes signing and 1-click cancel.",
  },
  {
    id: "spot_smart_fill",
    name: "Spot Smart Fill (TWAP Micro-Slicing)",
    category: "spot_execution",
    surface: "/t/[symbol]",
    owner: "user",
    controlledBy: ["ordersPaused", "maxOrderUsd", "walletDailyUsd"],
    summary: "Splits large/high-impact swaps into 2–5 sequential exact-bigint slices.",
  },
  {
    id: "atomic_bundles",
    name: "Atomic Multi-Leg Bundles",
    category: "spot_execution",
    surface: "/api/v1/orders/bundle/submit",
    owner: "admin",
    controlledBy: ["ordersPaused", "SENDER_URL"],
    summary: "Submits 2–5 signed transactions atomically via Helius sendBundle with RPC fallback.",
  },
  {
    id: "perps_execution",
    name: "Cross-Venue Perps Execution",
    category: "perps_execution",
    surface: "/t/[symbol], /perps",
    owner: "both",
    controlledBy: ["perpsEnabled", "perpsAllowedVenues", "perpsMaxLeverage", "perpsMaxNotionalUsd"],
    summary:
      "Live non-custodial perps on Pacifica, Bulk, GMTrade, and Jupiter Perps with guided 1-flow Fund & Open margin orchestration.",
  },
  {
    id: "perps_limit_tpsl",
    name: "Perps Limit Orders, Native TP/SL & Partial Close",
    category: "perps_execution",
    surface: "/t/[symbol], /profile",
    owner: "both",
    controlledBy: ["perpsEnabled", "perpsAllowedVenues"],
    summary: "Market/Limit + TIF (GTC/IOC/ALO), native TP/SL triggers, and 25–100% partial closes.",
  },
  {
    id: "cross_venue_arb_ticket",
    name: "Cross-Venue Basis / Arb Ticket",
    category: "perps_execution",
    surface: "/t/[symbol], /perps",
    owner: "both",
    controlledBy: ["perpsEnabled", "perpsAllowedVenues"],
    summary:
      "Detects crossed L2 spreads net of taker fees with sequential signing and 1-click unwind.",
  },
  {
    id: "unified_l2_orderbook",
    name: "Unified Multi-Venue L2 Orderbook",
    category: "market_intelligence",
    surface: "/t/[symbol], /perps",
    owner: "user",
    controlledBy: ["perpsAllowedVenues"],
    summary:
      "Real-time SSE/WS L2 orderbook aggregating 9 perps venues with brand logos and click-to-fill.",
  },
  {
    id: "coingecko_intelligence",
    name: "CoinGecko Market Intelligence & Screener",
    category: "market_intelligence",
    surface: "/, /explore, /t/[symbol]",
    owner: "both",
    controlledBy: ["COINGECKO_API_KEY", "COINGECKO_PLAN", "verifiedTokensOnlyDefault"],
    summary:
      "36 CoinGecko/GeckoTerminal endpoints, Pro WS, treemap health, screener, treasuries, and GT safety.",
  },
  {
    id: "execution_report",
    name: "Post-Trade Execution Cost Report",
    category: "market_intelligence",
    surface: "/report, /profile",
    owner: "user",
    controlledBy: ["COINGECKO_API_KEY", "SOLANA_RPC_URL"],
    summary:
      "Scores landed Solana swaps against closed pre-fill candles with explicit error bands, CSV export, and shareable PNG audit cards.",
  },
  {
    id: "privy_embedded_wallet",
    name: "Privy Embedded Wallets & Fiat On-Ramp",
    category: "wallet_portfolio",
    surface: "Global, /profile",
    owner: "both",
    controlledBy: [
      "NEXT_PUBLIC_PRIVY_APP_ID",
      "NEXT_PUBLIC_CARD_TOPUP",
      "NEXT_PUBLIC_BANK_DEPOSIT",
    ],
    summary:
      "Non-custodial email/social embedded Solana wallets, card/Apple Pay top-ups, and watchlist.",
  },
  {
    id: "perps_risk_desk",
    name: "Unified Risk Desk & Open Orders Manager",
    category: "wallet_portfolio",
    surface: "/profile, /t/[symbol]",
    owner: "user",
    controlledBy: ["perpsEnabled", "ordersPaused"],
    summary:
      "SVG distance-to-liquidation health bars, inline TP/SL edits, partial close, shareable PNG PnL cards, and 1-click cancel.",
  },
  {
    id: "ata_rent_reclaim",
    name: "1-Click Empty ATA Rent Reclaim",
    category: "wallet_portfolio",
    surface: "/profile, /api/v1/reclaim/*",
    owner: "user",
    controlledBy: ["SOLANA_RPC_URL", "SENDER_URL"],
    summary:
      "Scans zero-balance SPL/Token-2022 accounts and builds simulated exact-bytes CloseAccount txs returning locked SOL rent to the wallet.",
  },
  {
    id: "idle_sol_yield",
    name: "Non-Custodial Idle-SOL Yield (LSTs)",
    category: "wallet_portfolio",
    surface: "/profile",
    owner: "user",
    controlledBy: ["ordersPaused"],
    summary:
      "Surfaces idle native SOL above a 0.05 SOL gas reserve with live Sanctum/LST exchange rates and 1-click best-route staking.",
  },
  {
    id: "prime_financing_kamino",
    name: "Prime Financing & Live Kamino Yield",
    category: "wallet_portfolio",
    surface: "/profile, /api/v1/account/financing",
    owner: "user",
    controlledBy: ["SOLANA_RPC_URL"],
    summary:
      "Live observed Kamino Main Market supply/borrow APYs, non-custodial USDC borrow capacity, and active obligation tracking.",
  },
  {
    id: "cross_chain_bridge_deposit",
    name: "Cross-Chain Bridge Deposit & Live Status",
    category: "wallet_portfolio",
    surface: "Deposit modal, /api/v1/intents/*",
    owner: "both",
    controlledBy: ["RELAY_API_KEY", "LIFI_API_KEY"],
    summary:
      "Multi-solver EVM-to-Solana quotes (Mayan, deBridge, LI.FI, Relay) with Relay deposit-address generation and live settlement polling.",
  },
  {
    id: "price_alerts_push",
    name: "Web Push Price Alerts",
    category: "wallet_portfolio",
    surface: "/t/[symbol], /profile",
    owner: "both",
    controlledBy: ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"],
    summary: "Target-price watch rules delivered via signed Web Push notifications.",
  },
  {
    id: "gasless_sponsorship",
    name: "Gasless Fee Sponsorship (Privy & Kora)",
    category: "security_infra",
    surface: "/t/[symbol]",
    owner: "admin",
    controlledBy: [
      "gaslessEnabled",
      "privySponsorEnabled",
      "koraMaxLamports",
      "koraDailyLamports",
      "koraPerWalletDailyLamports",
    ],
    summary:
      "Optional sponsored Solana network fees via Privy native sponsor or Kora paymaster caps.",
  },
  {
    id: "sanctum_gateway_failover",
    name: "Sanctum Gateway Multi-Rail Failover",
    category: "security_infra",
    surface: "Order submission pipeline",
    owner: "admin",
    controlledBy: ["SANCTUM_GATEWAY_URL", "SANCTUM_GATEWAY_API_KEY"],
    summary:
      "Optional backup broadcast rail triggered automatically if both primary RPC and Helius Sender fail.",
  },
  {
    id: "tx_security_core",
    name: "Transaction Security & Edge Guardrails",
    category: "security_infra",
    surface: "Global API & Web",
    owner: "system",
    controlledBy: ["GEO_BLOCKED_COUNTRIES", "TRUSTED_PROXY_HOPS", "INTERNAL_TOKEN"],
    summary:
      "Exact-bytes signing, Lighthouse balance guards, zero-approval policy, strict nonce CSP, and rate limits.",
  },
]);

export const FeatureCategorySchema = picklistOf<FeatureCategory>({
  spot_execution: true,
  perps_execution: true,
  market_intelligence: true,
  wallet_portfolio: true,
  security_infra: true,
});

export const ControlOwnerSchema = picklistOf<ControlOwner>({
  user: true,
  admin: true,
  both: true,
  system: true,
});

export const FeatureLiveStatusSchema = picklistOf<FeatureLiveStatus>({
  live: true,
  disabled: true,
  optional: true,
});

export const AdminFeatureItemSchema: WireSchema<AdminFeatureItem> = v.strictObject({
  id: text(64),
  name: text(96),
  category: FeatureCategorySchema,
  surface: text(96),
  owner: ControlOwnerSchema,
  controlledBy: v.pipe(v.array(text(64)), v.maxLength(16)),
  summary: text(240),
  status: FeatureLiveStatusSchema,
  detail: text(160),
});
