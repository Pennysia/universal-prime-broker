import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { BINANCE_ENTRY } from "./entry";
import { BINANCE_RULES } from "./rules";

const rpc = new Proxy({} as Rpc, {
  get: (_target, method) => () => {
    throw new Error(`unexpected rpc.${String(method)}`);
  },
});
const deps: RegistryDeps = { clock: fixedClock(), timers: null, rpc };

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

function cred(overrides: Partial<ProviderCredential> = {}): ProviderCredential {
  return {
    key: secret("k"),
    secret: secret("s"),
    passphrase: null,
    project: null,
    ...overrides,
  };
}

describe("BINANCE_ENTRY", () => {
  it("enables Binance with key and secret and loads BINANCE_RULES", () => {
    const keys = { binance: cred() };
    expect(providerAvailability(keys, [BINANCE_ENTRY])).toEqual([
      { id: "binance", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry(keys, deps, [BINANCE_ENTRY]);
    const provider = registry.get("binance");
    expect(provider?.id).toBe("binance");
    expect(provider?.kind).toBe("aggregator");
    expect(provider?.needsKey).toBe(true);
    expect(provider?.needsWallet).toBe(false);
    expect(registry.rules()).toEqual(BINANCE_RULES);
  });

  it("keeps Binance off with needsKey when credential or secret is missing", () => {
    const incomplete = [
      { keys: {} },
      { keys: { binance: null } },
      { keys: { binance: cred({ secret: null }) } },
    ];
    for (const { keys } of incomplete) {
      expect(providerAvailability(keys, [BINANCE_ENTRY])).toEqual([
        { id: "binance", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [BINANCE_ENTRY]);
      expect(registry.list()).toEqual([]);
      expect(registry.get("binance")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });

  it("fails closed if create is called directly without key and secret", () => {
    expect(() => BINANCE_ENTRY.create(null, deps)).toThrow(/required/);
    expect(() => BINANCE_ENTRY.create(cred({ secret: null }), deps)).toThrow(/required/);
  });
});
