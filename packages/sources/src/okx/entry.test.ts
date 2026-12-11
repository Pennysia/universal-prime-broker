import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { OKX_ENTRY } from "./entry";
import { OKX_RULES } from "./rules";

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
    passphrase: secret("p"),
    project: null,
    ...overrides,
  };
}

describe("OKX_ENTRY", () => {
  it("enables OKX with key, secret and passphrase (project optional) and loads its rules", () => {
    for (const project of [null, "proj-123"]) {
      const keys = { okx: cred({ project }) };
      expect(providerAvailability(keys, [OKX_ENTRY])).toEqual([
        { id: "okx", enabled: true, needsKey: false },
      ]);
      const registry = buildRegistry(keys, deps, [OKX_ENTRY]);
      const provider = registry.get("okx");
      expect(provider?.id).toBe("okx");
      expect(provider?.kind).toBe("aggregator");
      expect(provider?.needsKey).toBe(true);
      expect(provider?.needsWallet).toBe(false);
      expect(registry.rules()).toEqual(OKX_RULES);
    }
  });

  it("keeps OKX off with needsKey when key, secret or passphrase is missing", () => {
    const incomplete = [
      { label: "missing credential", keys: {} },
      { label: "null credential", keys: { okx: null } },
      { label: "missing secret", keys: { okx: cred({ secret: null }) } },
      { label: "missing passphrase", keys: { okx: cred({ passphrase: null }) } },
    ];
    for (const { keys } of incomplete) {
      expect(providerAvailability(keys, [OKX_ENTRY])).toEqual([
        { id: "okx", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [OKX_ENTRY]);
      expect(registry.list()).toEqual([]);
      expect(registry.get("okx")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });

  it("fails closed if create is called directly without required parts", () => {
    expect(() => OKX_ENTRY.create(null, deps)).toThrow(/required/);
    expect(() => OKX_ENTRY.create(cred({ secret: null }), deps)).toThrow(/required/);
    expect(() => OKX_ENTRY.create(cred({ passphrase: null }), deps)).toThrow(/required/);
  });
});
