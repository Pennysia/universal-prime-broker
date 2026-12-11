import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { BITGET_ENTRY } from "./entry";
import { BITGET_RULES } from "./rules";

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

describe("BITGET_ENTRY", () => {
  it("enables Bitget Wallet with key and secret and loads BITGET_RULES", () => {
    const keys = { bitget: cred() };
    expect(providerAvailability(keys, [BITGET_ENTRY])).toEqual([
      { id: "bitget", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry(keys, deps, [BITGET_ENTRY]);
    const provider = registry.get("bitget");
    expect(provider?.id).toBe("bitget");
    expect(provider?.kind).toBe("aggregator");
    expect(provider?.needsKey).toBe(true);
    expect(provider?.needsWallet).toBe(false);
    expect(registry.rules()).toEqual(BITGET_RULES);
  });

  it("keeps Bitget Wallet off with needsKey when key or secret is missing", () => {
    const incomplete = [
      { label: "missing credential", keys: {} },
      { label: "null credential", keys: { bitget: null } },
      { label: "missing secret", keys: { bitget: cred({ secret: null }) } },
    ];
    for (const { keys } of incomplete) {
      expect(providerAvailability(keys, [BITGET_ENTRY])).toEqual([
        { id: "bitget", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [BITGET_ENTRY]);
      expect(registry.list()).toEqual([]);
      expect(registry.get("bitget")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });

  it("fails closed if create is called directly without key or secret", () => {
    expect(() => BITGET_ENTRY.create(null, deps)).toThrow(/required/);
    expect(() => BITGET_ENTRY.create(cred({ secret: null }), deps)).toThrow(/required/);
  });
});
