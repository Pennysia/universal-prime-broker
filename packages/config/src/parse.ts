/**
 * Parses the environment once into a frozen Config. Values are trimmed; empty means unset; a
 * bad value stops the boot with an error naming the variable and the reason, never the value.
 */
import { isIP } from "node:net";
import type { LogLevel, ProviderCredential, Secret, SecretUrl } from "@upb/core/model/runtime";
import { parseExtensionsConfig } from "./extensions";
import {
  type CoinGeckoPlanSetting,
  type Config,
  type ConfigKey,
  DEFAULTS,
  type KeyedProvider,
  MAX_SOLANA_RPC_RPS,
  MAX_TRUSTED_PROXY_HOPS,
  MIN_INTERNAL_TOKEN_LENGTH,
  PROVIDER_VARS,
} from "./schema";
import { secret, secretUrl } from "./secret";

export type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  override readonly name = "ConfigError";
  constructor(
    readonly variable: string,
    readonly reason: string,
  ) {
    super(`${variable}: ${reason}`);
  }
}

function read(env: Env, key: ConfigKey): string | null {
  const value = env[key]?.trim() ?? "";
  return value === "" ? DEFAULTS[key] : value;
}

function oneOf<T extends string>(key: ConfigKey, value: string, allowed: readonly T[]): T {
  const found = allowed.find((option) => option === value);
  if (found === undefined) throw new ConfigError(key, `expected one of ${allowed.join(", ")}`);
  return found;
}

function integer(key: ConfigKey, value: string, min: number, max: number): number {
  if (!/^\d{1,6}$/.test(value)) throw new ConfigError(key, `expected an integer ${min}-${max}`);
  const n = Number.parseInt(value, 10);
  if (n < min || n > max) throw new ConfigError(key, `expected an integer ${min}-${max}`);
  return n;
}

function url(key: ConfigKey, value: string): SecretUrl {
  try {
    return secretUrl(value);
  } catch (error) {
    const reason = error instanceof RangeError ? error.message : "not a valid URL";
    throw new ConfigError(key, reason);
  }
}

function key(name: ConfigKey, value: string | null): Secret | null {
  if (value === null) return null;
  if (/\s/.test(value)) throw new ConfigError(name, "must not contain spaces");
  return secret(value);
}

/** Comma-separated IPv4/IPv6 CIDR list (e.g. "10.0.0.0/8,fd00::/8"). */
function cidrList(name: ConfigKey, value: string | null): readonly string[] {
  if (value === null) return [];
  const items = value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0 || items.length > 32) {
    throw new ConfigError(name, "expected 1-32 comma-separated CIDRs");
  }
  for (const item of items) {
    const slash = item.indexOf("/");
    if (slash <= 0 || item.indexOf("/", slash + 1) >= 0) {
      throw new ConfigError(name, "expected IP/prefix CIDR");
    }
    const ip = item.slice(0, slash);
    const prefixText = item.slice(slash + 1);
    const kind = isIP(ip);
    if (kind === 0 || !/^\d{1,3}$/.test(prefixText)) {
      throw new ConfigError(name, "expected valid IPv4 or IPv6 CIDR");
    }
    const prefix = Number.parseInt(prefixText, 10);
    const maxPrefix = kind === 4 ? 32 : 128;
    if (prefix < 0 || prefix > maxPrefix) {
      throw new ConfigError(name, `prefix must be 0-${maxPrefix}`);
    }
  }
  return items;
}

/** Comma-separated ISO 3166-1 alpha-2 country codes (uppercased, deduplicated). */
function countryList(name: ConfigKey, value: string | null): readonly string[] {
  if (value === null) return [];
  const items = value
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0);
  if (items.length === 0 || items.length > 64) {
    throw new ConfigError(name, "expected 1-64 comma-separated ISO alpha-2 country codes");
  }
  const seen = new Set<string>();
  for (const code of items) {
    if (!/^[A-Z]{2}$/.test(code)) {
      throw new ConfigError(name, "expected two-letter ISO country codes");
    }
    seen.add(code);
  }
  return [...seen];
}

/** A public id (OKX project, Hashflow source): letters, digits and . _ - only. */
function publicId(name: ConfigKey, value: string | null): string | null {
  if (value === null) return null;
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(value)) throw new ConfigError(name, "not a valid id");
  return value;
}

/** Each keyed provider's credentials; a part set without its key stops the boot. */
function providerCredentials(env: Env): Record<KeyedProvider, ProviderCredential | null> {
  const out = {} as Record<KeyedProvider, ProviderCredential | null>;
  for (const [id, vars] of Object.entries(PROVIDER_VARS) as [
    KeyedProvider,
    { key: ConfigKey; secret?: ConfigKey; passphrase?: ConfigKey; project?: ConfigKey },
  ][]) {
    const main = key(vars.key, read(env, vars.key));
    const secretPart = vars.secret === undefined ? null : key(vars.secret, read(env, vars.secret));
    const passphrase =
      vars.passphrase === undefined ? null : key(vars.passphrase, read(env, vars.passphrase));
    const project =
      vars.project === undefined ? null : publicId(vars.project, read(env, vars.project));
    if (main === null) {
      const orphan = [
        [vars.secret, secretPart],
        [vars.passphrase, passphrase],
        [vars.project, project],
      ].find(([, part]) => part !== null);
      if (orphan !== undefined) throw new ConfigError(String(orphan[0]), `needs ${vars.key}`);
      out[id] = null;
      continue;
    }
    out[id] = { key: main, secret: secretPart, passphrase, project };
  }
  return out;
}

export function isProduction(nodeEnv: string | undefined): boolean {
  const value = nodeEnv?.trim();
  return value !== "development" && value !== "test";
}

export function parseConfig(env: Env): Config {
  const coingeckoKey = key("COINGECKO_API_KEY", read(env, "COINGECKO_API_KEY"));
  const coingeckoWebhookSecret = key(
    "COINGECKO_WEBHOOK_SECRET",
    read(env, "COINGECKO_WEBHOOK_SECRET"),
  );
  const plan = oneOf<CoinGeckoPlanSetting>("COINGECKO_PLAN", read(env, "COINGECKO_PLAN") ?? "", [
    "auto",
    "demo",
    "pro",
  ]);
  if (plan !== "auto" && coingeckoKey === null) {
    throw new ConfigError("COINGECKO_PLAN", "needs COINGECKO_API_KEY unless auto");
  }

  const sender = read(env, "SENDER_URL") ?? "off";
  const sanctumRaw = read(env, "SANCTUM_GATEWAY_URL");
  const sanctumGatewayUrl =
    sanctumRaw === null || sanctumRaw === "off" ? null : url("SANCTUM_GATEWAY_URL", sanctumRaw);
  const sanctumGatewayApiKey = key("SANCTUM_GATEWAY_API_KEY", read(env, "SANCTUM_GATEWAY_API_KEY"));
  const token = key("INTERNAL_TOKEN", read(env, "INTERNAL_TOKEN"));
  if (token !== null && token.reveal().length < MIN_INTERNAL_TOKEN_LENGTH) {
    throw new ConfigError("INTERNAL_TOKEN", `must be at least ${MIN_INTERNAL_TOKEN_LENGTH} chars`);
  }
  const host = read(env, "API_HOST") ?? "";
  if (!/^[A-Za-z0-9.:[\]-]+$/.test(host)) throw new ConfigError("API_HOST", "not a host");

  const fallbackRpcRaw = read(env, "SOLANA_RPC_FALLBACK_URL");
  const fallbackRpcUrl =
    fallbackRpcRaw === null ? null : url("SOLANA_RPC_FALLBACK_URL", fallbackRpcRaw);
  const rpcRpsRaw = read(env, "SOLANA_RPC_RPS");
  const rpcRps =
    rpcRpsRaw === null ? null : integer("SOLANA_RPC_RPS", rpcRpsRaw, 1, MAX_SOLANA_RPC_RPS);
  const trustedProxyCidrs = cidrList("TRUSTED_PROXY_CIDRS", read(env, "TRUSTED_PROXY_CIDRS"));
  const geoBlockedCountries = countryList(
    "GEO_BLOCKED_COUNTRIES",
    read(env, "GEO_BLOCKED_COUNTRIES"),
  );

  const config: Config = {
    production: isProduction(env["NODE_ENV"]),
    coingecko: {
      key: coingeckoKey,
      plan,
      ...(coingeckoWebhookSecret !== null ? { webhookSecret: coingeckoWebhookSecret } : {}),
    },
    solana: {
      rpcUrl: url("SOLANA_RPC_URL", read(env, "SOLANA_RPC_URL") ?? ""),
      fallbackRpcUrl,
      rpcRps,
      senderUrl: sender === "off" ? null : url("SENDER_URL", sender),
      sanctumGatewayUrl,
      sanctumGatewayApiKey,
    },
    providers: providerCredentials(env),
    server: {
      host,
      port: integer("API_PORT", read(env, "API_PORT") ?? "", 1, 65535),
      trustedProxyHops: integer(
        "TRUSTED_PROXY_HOPS",
        read(env, "TRUSTED_PROXY_HOPS") ?? "",
        0,
        MAX_TRUSTED_PROXY_HOPS,
      ),
      trustedProxyCidrs,
      geoBlockedCountries,
      internalToken: token,
    },
    extensions: parseExtensionsConfig(env, (variable, reason) => new ConfigError(variable, reason)),
    logLevel: oneOf<LogLevel>("LOG_LEVEL", read(env, "LOG_LEVEL") ?? "", [
      "debug",
      "info",
      "warn",
      "error",
    ]),
  };
  return deepFreeze(config);
}

function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object" && !Object.isFrozen(child)) deepFreeze(child);
  }
  return Object.freeze(value);
}

/** Loggable view of the config: secrets show only whether they are set, URLs only their origin. */
export function printConfig(config: Config): Readonly<Record<string, string | number | boolean>> {
  return {
    production: config.production,
    coingeckoKey: config.coingecko.key === null ? "unset" : "set",
    coingeckoPlan: config.coingecko.plan,
    coingeckoWebhookSecret: config.coingecko.webhookSecret === undefined ? "unset" : "set",
    solanaRpc: config.solana.rpcUrl.toString(),
    solanaRpcRps: config.solana.rpcRps ?? "default",
    sender: config.solana.senderUrl?.toString() ?? "off",
    providerKeys: (Object.keys(config.providers) as KeyedProvider[])
      .filter((id) => config.providers[id] !== null)
      .join(","),
    apiHost: config.server.host,
    apiPort: config.server.port,
    trustedProxyHops: config.server.trustedProxyHops,
    trustedProxyCidrs: config.server.trustedProxyCidrs.length,
    geoBlockedCountries: config.server.geoBlockedCountries.length,
    internalToken: config.server.internalToken === null ? "unset" : "set",
    logLevel: config.logLevel,
  };
}
