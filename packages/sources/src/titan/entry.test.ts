import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { TITAN_ENTRY } from "./entry";
import { TITAN_RULES } from "./rules";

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

const credential = (key: string): ProviderCredential => ({
  key: secret(key),
  secret: null,
  passphrase: null,
  project: null,
});

describe("TITAN_ENTRY", () => {
  it("is enabled with its rules when TITAN_API_KEY is present", () => {
    const keys = { titan: credential("test-key") };
    expect(providerAvailability(keys, [TITAN_ENTRY])).toEqual([
      { id: "titan", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry(keys, deps, [TITAN_ENTRY]);
    expect(registry.list().map((p) => [p.id, p.kind, p.needsKey, p.needsWallet])).toEqual([
      ["titan", "aggregator", true, false],
    ]);
    expect(registry.get("titan")?.id).toBe("titan");
    expect(registry.rules()).toEqual(TITAN_RULES);
  });

  it("is off and reports needsKey when TITAN_API_KEY is missing or null", () => {
    for (const keys of [{}, { titan: null }]) {
      expect(providerAvailability(keys, [TITAN_ENTRY])).toEqual([
        { id: "titan", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [TITAN_ENTRY]);
      expect(registry.list()).toEqual([]);
      expect(registry.get("titan")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });

  it("fails closed if create is invoked directly without a credential", () => {
    expect(() => TITAN_ENTRY.create(null, deps)).toThrow(/key is required/);
  });
});
