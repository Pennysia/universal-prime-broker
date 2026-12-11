/**
 * Parses the environment once into a frozen Config. Values are trimmed; empty means unset; a
 * bad value stops the boot with an error naming the variable and the reason, never the value.
 */
import type { LogLevel, ProviderCredential, Secret, SecretUrl } from "@upb/core/model/runtime";
import {
  type CoinGeckoPlanSetting,
  type Config,
  type ConfigKey,
  DEFAULTS,
  type KeyedProvider,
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
  const plan = oneOf<CoinGeckoPlanSetting>("COINGECKO_PLAN", read(env, "COINGECKO_PLAN") ?? "", [
    "auto",
    "demo",
    "pro",
  ]);
  if (plan !== "auto" && coingeckoKey === null) {
    throw new ConfigError("COINGECKO_PLAN", "needs COINGECKO_API_KEY unless auto");
  }

  const sender = read(env, "SENDER_URL") ?? "off";
  const token = key("INTERNAL_TOKEN", read(env, "INTERNAL_TOKEN"));
  if (token !== null && token.reveal().length < MIN_INTERNAL_TOKEN_LENGTH) {
    throw new ConfigError("INTERNAL_TOKEN", `must be at least ${MIN_INTERNAL_TOKEN_LENGTH} chars`);
  }
  const host = read(env, "API_HOST") ?? "";
  if (!/^[A-Za-z0-9.:[\]-]+$/.test(host)) throw new ConfigError("API_HOST", "not a host");

  const config: Config = {
    production: isProduction(env["NODE_ENV"]),
    coingecko: { key: coingeckoKey, plan },
    solana: {
      rpcUrl: url("SOLANA_RPC_URL", read(env, "SOLANA_RPC_URL") ?? ""),
      senderUrl: sender === "off" ? null : url("SENDER_URL", sender),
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
      internalToken: token,
    },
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
    solanaRpc: config.solana.rpcUrl.toString(),
    sender: config.solana.senderUrl?.toString() ?? "off",
    providerKeys: (Object.keys(config.providers) as KeyedProvider[])
      .filter((id) => config.providers[id] !== null)
      .join(","),
    apiHost: config.server.host,
    apiPort: config.server.port,
    trustedProxyHops: config.server.trustedProxyHops,
    internalToken: config.server.internalToken === null ? "unset" : "set",
    logLevel: config.logLevel,
  };
}
