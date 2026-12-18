/**
 * Optional extension config parsers (durable stores, operator controls, Web Push VAPID,
 * launchpad, perps, and Kora gasless). Every setting is optional and fails closed on bad values.
 */
import type { Secret, SecretUrl } from "@upb/core/model/runtime";
import { type ConfigKey, DEFAULTS, type ExtensionsConfig } from "./schema";
import { secret, secretUrl } from "./secret";

type Env = Readonly<Record<string, string | undefined>>;
type MakeError = (variable: string, reason: string) => Error;

function read(env: Env, key: ConfigKey): string | null {
  const value = env[key]?.trim() ?? "";
  return value === "" ? DEFAULTS[key] : value;
}

function parseBool(key: ConfigKey, raw: string | null, fail: MakeError): boolean {
  if (raw === null) return false;
  const lower = raw.toLowerCase();
  if (lower === "true" || lower === "1") return true;
  if (lower === "false" || lower === "0") return false;
  throw fail(key, "expected true, false, 1, or 0");
}

function parsePosNum(
  key: ConfigKey,
  raw: string | null,
  max: number,
  fail: MakeError,
): number | null {
  if (raw === null) return null;
  if (!/^\d+(?:\.\d{1,6})?$/.test(raw)) throw fail(key, "expected a positive number");
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > max) throw fail(key, `must be > 0 and <= ${max}`);
  return n;
}

function parsePosBigInt(key: ConfigKey, raw: string | null, fail: MakeError): bigint | null {
  if (raw === null) return null;
  if (!/^\d{1,24}$/.test(raw)) throw fail(key, "expected a positive integer");
  const v = BigInt(raw);
  if (v <= 0n) throw fail(key, "must be > 0");
  return v;
}

function parseSecret(key: ConfigKey, raw: string | null, fail: MakeError): Secret | null {
  if (raw === null) return null;
  if (/\s/.test(raw)) throw fail(key, "must not contain spaces");
  return secret(raw);
}

function parseUrl(key: ConfigKey, raw: string | null, fail: MakeError): SecretUrl | null {
  if (raw === null) return null;
  try {
    return secretUrl(raw);
  } catch (err) {
    throw fail(key, err instanceof RangeError ? err.message : "not a valid URL");
  }
}

function parseCsvIds(key: ConfigKey, raw: string | null, fail: MakeError): readonly string[] {
  if (raw === null) return [];
  const items = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  for (const item of items) {
    if (!/^[a-z0-9_-]{1,32}$/.test(item)) throw fail(key, "expected comma-separated identifiers");
  }
  return [...new Set(items)];
}

function parseFilePath(key: ConfigKey, raw: string | null, fail: MakeError): string | null {
  if (raw === null) return null;
  if (raw.includes("\0") || raw.length > 512) throw fail(key, "not a valid file path");
  return raw;
}

export function parseExtensionsConfig(env: Env, fail: MakeError): ExtensionsConfig {
  const orderStorePath = parseFilePath("ORDER_STORE_PATH", read(env, "ORDER_STORE_PATH"), fail);
  const rateLimitStorePath = parseFilePath(
    "RATE_LIMIT_STORE_PATH",
    read(env, "RATE_LIMIT_STORE_PATH"),
    fail,
  );
  const stateSyncUrl = parseUrl("STATE_SYNC_URL", read(env, "STATE_SYNC_URL"), fail);

  const ops = {
    ordersPaused: parseBool("OPS_ORDERS_PAUSED", read(env, "OPS_ORDERS_PAUSED"), fail),
    pausedSources: parseCsvIds("OPS_PAUSED_SOURCES", read(env, "OPS_PAUSED_SOURCES"), fail),
    maxOrderUsd: parsePosNum("OPS_MAX_ORDER_USD", read(env, "OPS_MAX_ORDER_USD"), 1e9, fail),
    walletDailyUsd: parsePosNum(
      "OPS_WALLET_DAILY_USD",
      read(env, "OPS_WALLET_DAILY_USD"),
      1e9,
      fail,
    ),
  };

  const vapidPublicKey = read(env, "VAPID_PUBLIC_KEY");
  const vapidPrivateKey = parseSecret("VAPID_PRIVATE_KEY", read(env, "VAPID_PRIVATE_KEY"), fail);
  const vapidSubject = read(env, "VAPID_SUBJECT");

  const tokensXyzApiKey = parseSecret("TOKENS_XYZ_API_KEY", read(env, "TOKENS_XYZ_API_KEY"), fail);

  const perpsVenues = parseCsvIds("PERPS_ALLOWED_VENUES", read(env, "PERPS_ALLOWED_VENUES"), fail);
  const perps = {
    enabled: parseBool("PERPS_ENABLED", read(env, "PERPS_ENABLED"), fail),
    allowedVenues: perpsVenues,
    maxLeverage: parsePosNum("PERPS_MAX_LEVERAGE", read(env, "PERPS_MAX_LEVERAGE"), 500, fail),
    maxNotionalUsd: parsePosNum(
      "PERPS_MAX_NOTIONAL_USD",
      read(env, "PERPS_MAX_NOTIONAL_USD"),
      1e8,
      fail,
    ),
    pacificaApiKey: parseSecret("PACIFICA_API_KEY", read(env, "PACIFICA_API_KEY"), fail),
  };

  const gasless = {
    enabled: parseBool("GASLESS_ENABLED", read(env, "GASLESS_ENABLED"), fail),
    koraUrl: parseUrl("KORA_URL", read(env, "KORA_URL"), fail),
    koraApiKey: parseSecret("KORA_API_KEY", read(env, "KORA_API_KEY"), fail),
    feePayerAddress: read(env, "KORA_FEE_PAYER_ADDRESS"),
    feePaymentOwner: read(env, "KORA_FEE_PAYMENT_OWNER"),
    maxFeeRaw: parsePosBigInt("KORA_MAX_FEE_RAW", read(env, "KORA_MAX_FEE_RAW"), fail),
    maxLamports: parsePosBigInt("KORA_MAX_LAMPORTS", read(env, "KORA_MAX_LAMPORTS"), fail),
    dailyLamports: parsePosBigInt("KORA_DAILY_LAMPORTS", read(env, "KORA_DAILY_LAMPORTS"), fail),
    perWalletDailyLamports: parsePosBigInt(
      "KORA_PER_WALLET_DAILY_LAMPORTS",
      read(env, "KORA_PER_WALLET_DAILY_LAMPORTS"),
      fail,
    ),
    privySponsorEnabled: parseBool(
      "PRIVY_SPONSOR_ENABLED",
      read(env, "PRIVY_SPONSOR_ENABLED"),
      fail,
    ),
    privyAppId: read(env, "PRIVY_APP_ID"),
    privyAppSecret: parseSecret("PRIVY_APP_SECRET", read(env, "PRIVY_APP_SECRET"), fail),
    privyFeePayerAddress: read(env, "PRIVY_FEE_PAYER_ADDRESS"),
  };

  const intents = {
    mayanApiKey: parseSecret("MAYAN_API_KEY", read(env, "MAYAN_API_KEY"), fail),
  };

  return {
    stores: { orderStorePath, rateLimitStorePath, stateSyncUrl },
    ops,
    alerts: { vapidPublicKey, vapidPrivateKey, vapidSubject },
    launchpad: { tokensXyzApiKey },
    perps,
    gasless,
    intents,
  };
}
