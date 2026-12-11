import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { LIQUIDMESH_ENTRY } from "./entry";
import { LIQUIDMESH_RULES } from "./rules";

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

// RFC 8032 Section 7.1 Test Vector 1 seed (public test vector).
const TEST_SEED = Buffer.from(
  "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  "hex",
).toString("base64url");

function cred(overrides: Partial<ProviderCredential> = {}): ProviderCredential {
  return {
    key: secret("lm-key"),
    secret: secret(TEST_SEED),
    passphrase: null,
    project: null,
    ...overrides,
  };
}

describe("LIQUIDMESH_ENTRY", () => {
  it("enables LiquidMesh with key and secret and loads its rules with needsWallet true", () => {
    const keys = { liquidmesh: cred() };
    expect(providerAvailability(keys, [LIQUIDMESH_ENTRY])).toEqual([
      { id: "liquidmesh", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry(keys, deps, [LIQUIDMESH_ENTRY]);
    const provider = registry.get("liquidmesh");
    expect(provider?.id).toBe("liquidmesh");
    expect(provider?.kind).toBe("aggregator");
    expect(provider?.needsKey).toBe(true);
    expect(provider?.needsWallet).toBe(true);
    expect(registry.rules()).toEqual(LIQUIDMESH_RULES);
  });

  it("keeps LiquidMesh off with needsKey when credential or secret is missing", () => {
    const incomplete = [
      { keys: {} },
      { keys: { liquidmesh: null } },
      { keys: { liquidmesh: cred({ secret: null }) } },
    ];
    for (const { keys } of incomplete) {
      expect(providerAvailability(keys, [LIQUIDMESH_ENTRY])).toEqual([
        { id: "liquidmesh", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [LIQUIDMESH_ENTRY]);
      expect(registry.list()).toEqual([]);
      expect(registry.get("liquidmesh")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });

  it("fails closed if create is called directly without key or secret", () => {
    expect(() => LIQUIDMESH_ENTRY.create(null, deps)).toThrow(/required/);
    expect(() => LIQUIDMESH_ENTRY.create(cred({ secret: null }), deps)).toThrow(/required/);
  });
});
