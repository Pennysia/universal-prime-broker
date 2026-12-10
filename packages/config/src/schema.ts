/**
 * The single list of environment variables (design 2.5). Only this package reads process.env.
 * `.env.example` must list exactly CONFIG_KEYS + WEB_ENV_KEYS + TEST_ENV_KEYS (tested).
 */
import type { LogLevel, Secret, SecretUrl } from "@upb/core/model/runtime";

export const CONFIG_KEYS = [
  "COINGECKO_API_KEY",
  "COINGECKO_PLAN",
  "SOLANA_RPC_URL",
  "SENDER_URL",
  "JUPITER_API_KEY",
  "API_HOST",
  "API_PORT",
  "TRUSTED_PROXY_HOPS",
  "INTERNAL_TOKEN",
  "LOG_LEVEL",
] as const;

/** Read only by apps/web/next.config.ts. */
export const WEB_ENV_KEYS = ["API_ORIGIN"] as const;
/** Read only by packages/testkit/src/live.ts. */
export const TEST_ENV_KEYS = ["UPB_LIVE"] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];

/** Defaults as text; unset means "no value" (keyless or off). */
export const DEFAULTS: Readonly<Record<ConfigKey, string | null>> = {
  COINGECKO_API_KEY: null,
  COINGECKO_PLAN: "auto",
  SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com",
  SENDER_URL: "https://sender.helius-rpc.com/fast?swqos_only=true",
  JUPITER_API_KEY: null,
  API_HOST: "127.0.0.1",
  API_PORT: "4020",
  TRUSTED_PROXY_HOPS: "0",
  INTERNAL_TOKEN: null,
  LOG_LEVEL: "info",
};

export const WEB_DEFAULTS = { API_ORIGIN: "http://127.0.0.1:4020" } as const;

export const MIN_INTERNAL_TOKEN_LENGTH = 32;
export const MAX_TRUSTED_PROXY_HOPS = 5;

export type CoinGeckoPlanSetting = "auto" | "demo" | "pro";

export interface Config {
  /** Any NODE_ENV other than development or test (fail closed). */
  production: boolean;
  coingecko: { key: Secret | null; plan: CoinGeckoPlanSetting };
  solana: { rpcUrl: SecretUrl; senderUrl: SecretUrl | null };
  providers: { jupiterKey: Secret | null };
  server: { host: string; port: number; trustedProxyHops: number; internalToken: Secret | null };
  logLevel: LogLevel;
}
