import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { ConfigError, isProduction, parseConfig, printConfig } from "./parse";
import { CONFIG_KEYS, TEST_ENV_KEYS, WEB_ENV_KEYS } from "./schema";
import { secret, secretUrl } from "./secret";

const EXAMPLE = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
const KEY = "x".repeat(40);

function exampleEntries(): { key: string; value: string; commented: boolean }[] {
  const lines = EXAMPLE.split("\n");
  return lines.flatMap((line, i) => {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match === null) return [];
    return [
      { key: match[1] ?? "", value: match[2] ?? "", commented: /^#/.test(lines[i - 1] ?? "") },
    ];
  });
}

function failure(env: Record<string, string>): ConfigError {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected a ConfigError");
}

describe(".env.example", () => {
  it("lists exactly the schema, web and test keys, each once with a comment", () => {
    const entries = exampleEntries();
    const keys = entries.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual([...CONFIG_KEYS, ...WEB_ENV_KEYS, ...TEST_ENV_KEYS].sort());
    for (const entry of entries) expect(entry.commented, entry.key).toBe(true);
  });

  it("changes nothing when copied: every value is empty, so the defaults apply", () => {
    const env = Object.fromEntries(exampleEntries().map((entry) => [entry.key, entry.value]));
    for (const value of Object.values(env)) expect(value).toBe("");
    expect(printConfig(parseConfig(env))).toEqual(printConfig(parseConfig({})));
  });
});

describe("parseConfig", () => {
  it("runs keyless on defaults, frozen, and production unless told otherwise", () => {
    const config = parseConfig({});
    expect(config.coingecko).toEqual({ key: null, plan: "auto" });
    expect(config.solana.rpcUrl.origin).toBe("https://api.mainnet-beta.solana.com");
    expect(config.solana.fallbackRpcUrl).toBeNull();
    expect(config.solana.rpcRps).toBeNull();
    expect(config.solana.senderUrl?.origin).toBe("https://sender.helius-rpc.com");
    expect(config.server).toEqual({
      host: "127.0.0.1",
      port: 4020,
      trustedProxyHops: 0,
      trustedProxyCidrs: [],
      geoBlockedCountries: [],
      internalToken: null,
    });
    expect(config.logLevel).toBe("info");
    expect(config.production).toBe(true);
    expect(Object.isFrozen(config) && Object.isFrozen(config.server)).toBe(true);
  });

  it("trims values and treats empty as unset", () => {
    const config = parseConfig({ API_PORT: " 4100 ", LOG_LEVEL: "", NODE_ENV: "test" });
    expect(config.server.port).toBe(4100);
    expect(config.logLevel).toBe("info");
    expect(config.production).toBe(false);
  });

  it("fails closed: only development and test are not production", () => {
    expect(isProduction(undefined)).toBe(true);
    expect(isProduction("staging")).toBe(true);
    expect(isProduction("Development")).toBe(true);
    expect(isProduction("development")).toBe(false);
    expect(isProduction("test")).toBe(false);
  });

  it("turns the sender off and reads keys", () => {
    const config = parseConfig({
      SENDER_URL: "off",
      COINGECKO_API_KEY: KEY,
      COINGECKO_PLAN: "pro",
      COINGECKO_WEBHOOK_SECRET: KEY,
    });
    expect(config.solana.senderUrl).toBeNull();
    expect(config.coingecko.key?.reveal()).toBe(KEY);
    expect(config.coingecko.plan).toBe("pro");
    expect(config.coingecko.webhookSecret?.reveal()).toBe(KEY);
  });

  it.each([
    [{ API_PORT: "0" }, "API_PORT"],
    [{ API_PORT: "70000" }, "API_PORT"],
    [{ API_PORT: "80a" }, "API_PORT"],
    [{ TRUSTED_PROXY_HOPS: "6" }, "TRUSTED_PROXY_HOPS"],
    [{ LOG_LEVEL: "trace" }, "LOG_LEVEL"],
    [{ COINGECKO_PLAN: "analyst" }, "COINGECKO_PLAN"],
    [{ COINGECKO_PLAN: "demo" }, "COINGECKO_PLAN"],
    [{ COINGECKO_WEBHOOK_SECRET: "bad secret" }, "COINGECKO_WEBHOOK_SECRET"],
    [{ SOLANA_RPC_URL: "http://rpc.example.com" }, "SOLANA_RPC_URL"],
    [{ SOLANA_RPC_URL: "not a url" }, "SOLANA_RPC_URL"],
    [{ SOLANA_RPC_FALLBACK_URL: "http://rpc-backup.example.com" }, "SOLANA_RPC_FALLBACK_URL"],
    [{ SOLANA_RPC_FALLBACK_URL: "not a url" }, "SOLANA_RPC_FALLBACK_URL"],
    [{ SENDER_URL: "ftp://sender.example.com" }, "SENDER_URL"],
    [{ INTERNAL_TOKEN: "short" }, "INTERNAL_TOKEN"],
    [{ JUPITER_API_KEY: "a b" }, "JUPITER_API_KEY"],
    [{ API_HOST: "bad host" }, "API_HOST"],
    [{ SOLANA_RPC_RPS: "0" }, "SOLANA_RPC_RPS"],
    [{ SOLANA_RPC_RPS: "501" }, "SOLANA_RPC_RPS"],
    [{ TRUSTED_PROXY_CIDRS: "10.0.0.1" }, "TRUSTED_PROXY_CIDRS"],
    [{ TRUSTED_PROXY_CIDRS: "10.0.0.0/33" }, "TRUSTED_PROXY_CIDRS"],
    [{ GEO_BLOCKED_COUNTRIES: "USA" }, "GEO_BLOCKED_COUNTRIES"],
  ])("refuses %o naming %s and never the value", (env, variable) => {
    const error = failure(env);
    expect(error.variable).toBe(variable);
    expect(error.message.startsWith(`${variable}: `)).toBe(true);
    for (const value of Object.values(env)) {
      if (value.length > 3) expect(error.message).not.toContain(value);
    }
  });

  it("allows http only on localhost", () => {
    const config = parseConfig({
      SOLANA_RPC_URL: "http://127.0.0.1:8899",
      SOLANA_RPC_FALLBACK_URL: "https://backup-rpc.example.com/?api-key=secret-token",
    });
    expect(config.solana.rpcUrl.origin).toBe("http://127.0.0.1:8899");
    expect(config.solana.fallbackRpcUrl?.origin).toBe("https://backup-rpc.example.com");
    expect(`${config.solana.fallbackRpcUrl}`).toBe("https://backup-rpc.example.com/***");
  });

  it("parses paid RPC RPS, trusted proxy CIDRs and geo-blocked countries", () => {
    const config = parseConfig({
      SOLANA_RPC_RPS: "50",
      TRUSTED_PROXY_CIDRS: "10.0.0.0/8, fd00::/8",
      GEO_BLOCKED_COUNTRIES: "cu, ir, cu",
    });
    expect(config.solana.rpcRps).toBe(50);
    expect(config.server.trustedProxyCidrs).toEqual(["10.0.0.0/8", "fd00::/8"]);
    expect(config.server.geoBlockedCountries).toEqual(["CU", "IR"]);
  });
});

describe("secrets", () => {
  it("never serialise through JSON, template strings or inspect", () => {
    const key = secret(KEY);
    const rpc = secretUrl(`https://rpc.example.com/v1?api-key=${KEY}`);
    const config = parseConfig({
      COINGECKO_API_KEY: KEY,
      COINGECKO_WEBHOOK_SECRET: KEY,
      SOLANA_RPC_URL: `https://rpc.example.com/?api-key=${KEY}`,
      INTERNAL_TOKEN: KEY,
    });
    const outputs = [
      JSON.stringify(config),
      `${key} ${rpc}`,
      String(key),
      inspect(config, { depth: 10 }),
      inspect(key),
      JSON.stringify(printConfig(config)),
    ];
    for (const output of outputs) expect(output).not.toContain(KEY);
    expect(`${rpc}`).toBe("https://rpc.example.com/***");
    expect(rpc.reveal().searchParams.get("api-key")).toBe(KEY);
  });

  it("refuses credentials in a URL", () => {
    expect(() => secretUrl("https://user:pass@rpc.example.com")).toThrow(RangeError);
  });
});

describe("provider credentials", () => {
  it("reads every part of a provider's key and keeps keyless providers null", () => {
    const config = parseConfig({
      OKX_API_KEY: "k1",
      OKX_API_SECRET: "s1",
      OKX_API_PASSPHRASE: "p1",
      HASHFLOW_API_KEY: "k2",
      HASHFLOW_SOURCE: "upb",
    });
    expect(config.providers.okx?.secret?.reveal()).toBe("s1");
    expect(config.providers.okx?.project).toBeNull();
    expect(config.providers.hashflow?.project).toBe("upb");
    expect(config.providers.zerox).toBeNull();
    expect(printConfig(config)["providerKeys"]).toBe("okx,hashflow");
  });

  it("stops the boot for a part set without its key, naming the part", () => {
    expect(() => parseConfig({ BITGET_API_SECRET: "s" })).toThrow(/^BITGET_API_SECRET: needs/);
    expect(() => parseConfig({ HASHFLOW_API_KEY: "k", HASHFLOW_SOURCE: "a b" })).toThrow(
      /HASHFLOW_SOURCE/,
    );
  });
});
