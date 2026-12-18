/**
 * The single list of environment variables (design 2.5). Only this package reads process.env.
 * `.env.example` must list exactly CONFIG_KEYS + WEB_ENV_KEYS + TEST_ENV_KEYS (tested).
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { LogLevel, ProviderCredential, Secret, SecretUrl } from "@upb/core/model/runtime";

export const CONFIG_KEYS = [
  "COINGECKO_API_KEY",
  "COINGECKO_PLAN",
  "COINGECKO_WEBHOOK_SECRET",
  "SOLANA_RPC_URL",
  "SOLANA_RPC_FALLBACK_URL",
  "SOLANA_RPC_RPS",
  "SENDER_URL",
  "SANCTUM_GATEWAY_URL",
  "SANCTUM_GATEWAY_API_KEY",
  "JUPITER_API_KEY",
  "ZEROX_API_KEY",
  "TITAN_API_KEY",
  "OKX_API_KEY",
  "OKX_API_SECRET",
  "OKX_API_PASSPHRASE",
  "OKX_PROJECT_ID",
  "DFLOW_API_KEY",
  "BITGET_API_KEY",
  "BITGET_API_SECRET",
  "BINANCE_API_KEY",
  "BINANCE_API_SECRET",
  "HASHFLOW_API_KEY",
  "HASHFLOW_SOURCE",
  "LIQUIDMESH_API_KEY",
  "LIQUIDMESH_PRIVATE_KEY",
  "JUPITERZ_API_KEY",
  "ONEINCH_API_KEY",
  "DELORA_API_KEY",
  "DELORA_PROJECT_ID",
  "SUNRISE_API_KEY",
  "LIFI_API_KEY",
  "RELAY_API_KEY",
  "RANGO_API_KEY",
  "ROCKETX_API_KEY",
  "MAYAN_API_KEY",
  "API_HOST",
  "API_PORT",
  "TRUSTED_PROXY_HOPS",
  "TRUSTED_PROXY_CIDRS",
  "GEO_BLOCKED_COUNTRIES",
  "INTERNAL_TOKEN",
  "LOG_LEVEL",
  "ORDER_STORE_PATH",
  "RATE_LIMIT_STORE_PATH",
  "STATE_SYNC_URL",
  "OPS_ORDERS_PAUSED",
  "OPS_PAUSED_SOURCES",
  "OPS_MAX_ORDER_USD",
  "OPS_WALLET_DAILY_USD",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "TOKENS_XYZ_API_KEY",
  "PERPS_ENABLED",
  "PERPS_ALLOWED_VENUES",
  "PERPS_MAX_LEVERAGE",
  "PERPS_MAX_NOTIONAL_USD",
  "PACIFICA_API_KEY",
  "GASLESS_ENABLED",
  "KORA_URL",
  "KORA_API_KEY",
  "KORA_FEE_PAYER_ADDRESS",
  "KORA_FEE_PAYMENT_OWNER",
  "KORA_MAX_FEE_RAW",
  "KORA_MAX_LAMPORTS",
  "KORA_DAILY_LAMPORTS",
  "KORA_PER_WALLET_DAILY_LAMPORTS",
  "PRIVY_APP_ID",
  "PRIVY_APP_SECRET",
  "PRIVY_SPONSOR_ENABLED",
  "PRIVY_FEE_PAYER_ADDRESS",
] as const;

/** Read only by apps/web/next.config.ts. */
export const WEB_ENV_KEYS = [
  "API_ORIGIN",
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "NEXT_PUBLIC_CARD_TOPUP",
  "NEXT_PUBLIC_BANK_DEPOSIT",
  "NEXT_PUBLIC_FUNDING_ENV",
] as const;
/** Read only by packages/testkit/src/live.ts. */
export const TEST_ENV_KEYS = ["UPB_LIVE"] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];

interface CredentialVars {
  key: ConfigKey;
  secret?: ConfigKey;
  passphrase?: ConfigKey;
  project?: ConfigKey;
}

/** Which variables hold each keyed provider's credentials. */
export const PROVIDER_VARS = {
  jupiter: { key: "JUPITER_API_KEY" },
  zerox: { key: "ZEROX_API_KEY" },
  titan: { key: "TITAN_API_KEY" },
  okx: {
    key: "OKX_API_KEY",
    secret: "OKX_API_SECRET",
    passphrase: "OKX_API_PASSPHRASE",
    project: "OKX_PROJECT_ID",
  },
  dflow: { key: "DFLOW_API_KEY" },
  bitget: { key: "BITGET_API_KEY", secret: "BITGET_API_SECRET" },
  binance: { key: "BINANCE_API_KEY", secret: "BINANCE_API_SECRET" },
  hashflow: { key: "HASHFLOW_API_KEY", project: "HASHFLOW_SOURCE" },
  liquidmesh: { key: "LIQUIDMESH_API_KEY", secret: "LIQUIDMESH_PRIVATE_KEY" },
  jupiterz: { key: "JUPITERZ_API_KEY" },
  oneinch: { key: "ONEINCH_API_KEY" },
  delora: { key: "DELORA_API_KEY", project: "DELORA_PROJECT_ID" },
  sunrise: { key: "SUNRISE_API_KEY" },
  lifi: { key: "LIFI_API_KEY" },
  relay: { key: "RELAY_API_KEY" },
  rango: { key: "RANGO_API_KEY" },
  rocketx: { key: "ROCKETX_API_KEY" },
} as const satisfies Partial<Record<ProviderId, CredentialVars>>;

export type KeyedProvider = keyof typeof PROVIDER_VARS;

/** Defaults as text; unset means "no value" (keyless or off). */
export const DEFAULTS: Readonly<Record<ConfigKey, string | null>> = {
  COINGECKO_API_KEY: null,
  COINGECKO_PLAN: "auto",
  COINGECKO_WEBHOOK_SECRET: null,
  SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
  SOLANA_RPC_FALLBACK_URL: null,
  SOLANA_RPC_RPS: null,
  SENDER_URL: "https://sender.helius-rpc.com/fast?swqos_only=true",
  SANCTUM_GATEWAY_URL: null,
  SANCTUM_GATEWAY_API_KEY: null,
  JUPITER_API_KEY: null,
  ZEROX_API_KEY: null,
  TITAN_API_KEY: null,
  OKX_API_KEY: null,
  OKX_API_SECRET: null,
  OKX_API_PASSPHRASE: null,
  OKX_PROJECT_ID: null,
  DFLOW_API_KEY: null,
  BITGET_API_KEY: null,
  BITGET_API_SECRET: null,
  BINANCE_API_KEY: null,
  BINANCE_API_SECRET: null,
  HASHFLOW_API_KEY: null,
  HASHFLOW_SOURCE: null,
  LIQUIDMESH_API_KEY: null,
  LIQUIDMESH_PRIVATE_KEY: null,
  JUPITERZ_API_KEY: null,
  ONEINCH_API_KEY: null,
  DELORA_API_KEY: null,
  DELORA_PROJECT_ID: null,
  SUNRISE_API_KEY: null,
  LIFI_API_KEY: null,
  RELAY_API_KEY: null,
  RANGO_API_KEY: null,
  ROCKETX_API_KEY: null,
  MAYAN_API_KEY: null,
  API_HOST: "127.0.0.1",
  API_PORT: "4020",
  TRUSTED_PROXY_HOPS: "0",
  TRUSTED_PROXY_CIDRS: null,
  GEO_BLOCKED_COUNTRIES: null,
  INTERNAL_TOKEN: null,
  LOG_LEVEL: "info",
  ORDER_STORE_PATH: null,
  RATE_LIMIT_STORE_PATH: null,
  STATE_SYNC_URL: null,
  OPS_ORDERS_PAUSED: null,
  OPS_PAUSED_SOURCES: null,
  OPS_MAX_ORDER_USD: null,
  OPS_WALLET_DAILY_USD: null,
  VAPID_PUBLIC_KEY: null,
  VAPID_PRIVATE_KEY: null,
  VAPID_SUBJECT: null,
  TOKENS_XYZ_API_KEY: null,
  PERPS_ENABLED: null,
  PERPS_ALLOWED_VENUES: null,
  PERPS_MAX_LEVERAGE: null,
  PERPS_MAX_NOTIONAL_USD: null,
  PACIFICA_API_KEY: null,
  GASLESS_ENABLED: null,
  KORA_URL: null,
  KORA_API_KEY: null,
  KORA_FEE_PAYER_ADDRESS: null,
  KORA_FEE_PAYMENT_OWNER: null,
  KORA_MAX_FEE_RAW: null,
  KORA_MAX_LAMPORTS: null,
  KORA_DAILY_LAMPORTS: null,
  KORA_PER_WALLET_DAILY_LAMPORTS: null,
  PRIVY_APP_ID: null,
  PRIVY_APP_SECRET: null,
  PRIVY_SPONSOR_ENABLED: null,
  PRIVY_FEE_PAYER_ADDRESS: null,
};

export const WEB_DEFAULTS = { API_ORIGIN: "http://127.0.0.1:4020" } as const;

export const MIN_INTERNAL_TOKEN_LENGTH = 32;
export const MAX_TRUSTED_PROXY_HOPS = 5;
export const MAX_SOLANA_RPC_RPS = 500;

export type CoinGeckoPlanSetting = "auto" | "demo" | "pro";

export interface ExtensionsConfig {
  stores: {
    orderStorePath: string | null;
    rateLimitStorePath: string | null;
    stateSyncUrl?: SecretUrl | null;
  };
  ops: {
    ordersPaused: boolean;
    pausedSources: readonly string[];
    maxOrderUsd: number | null;
    walletDailyUsd: number | null;
  };
  alerts: {
    vapidPublicKey: string | null;
    vapidPrivateKey: Secret | null;
    vapidSubject: string | null;
  };
  launchpad: { tokensXyzApiKey: Secret | null };
  perps: {
    enabled: boolean;
    allowedVenues: readonly string[];
    maxLeverage: number | null;
    maxNotionalUsd: number | null;
    pacificaApiKey: Secret | null;
  };
  gasless: {
    enabled: boolean;
    koraUrl: SecretUrl | null;
    koraApiKey: Secret | null;
    feePayerAddress: string | null;
    feePaymentOwner: string | null;
    maxFeeRaw: bigint | null;
    maxLamports: bigint | null;
    dailyLamports: bigint | null;
    perWalletDailyLamports: bigint | null;
    privySponsorEnabled: boolean;
    privyAppId: string | null;
    privyAppSecret: Secret | null;
    privyFeePayerAddress: string | null;
  };
  intents: {
    mayanApiKey: Secret | null;
  };
}

export interface Config {
  /** Any NODE_ENV other than development or test (fail closed). */
  production: boolean;
  coingecko: { key: Secret | null; plan: CoinGeckoPlanSetting; webhookSecret?: Secret | undefined };
  solana: {
    rpcUrl: SecretUrl;
    fallbackRpcUrl: SecretUrl | null;
    rpcRps: number | null;
    senderUrl: SecretUrl | null;
    sanctumGatewayUrl?: SecretUrl | null;
    sanctumGatewayApiKey?: Secret | null;
  };
  /** null: the provider's key is unset. */
  providers: Readonly<Record<KeyedProvider, ProviderCredential | null>>;
  server: {
    host: string;
    port: number;
    trustedProxyHops: number;
    trustedProxyCidrs: readonly string[];
    geoBlockedCountries: readonly string[];
    internalToken: Secret | null;
  };
  extensions: ExtensionsConfig;
  logLevel: LogLevel;
}
