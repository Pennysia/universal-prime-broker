import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { HASHFLOW_ENTRY } from "./entry";
import { HASHFLOW_RULES } from "./rules";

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

const fullCredential: ProviderCredential = {
  key: secret("hf-test-key"),
  secret: null,
  passphrase: null,
  project: "upb-spot",
};

describe("HASHFLOW_ENTRY", () => {
  it("turns on with rules when both key and project (source) are set", () => {
    const keys = { hashflow: fullCredential };
    expect(providerAvailability(keys, [HASHFLOW_ENTRY])).toEqual([
      { id: "hashflow", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry(keys, deps, [HASHFLOW_ENTRY]);
    const provider = registry.get("hashflow");
    expect(provider?.id).toBe("hashflow");
    expect(provider?.kind).toBe("rfq");
    expect(provider?.needsKey).toBe(true);
    expect(provider?.needsWallet).toBe(false);
    expect(registry.rules()).toEqual(HASHFLOW_RULES);
  });

  it("stays off and reports needsKey when credential or project (source) is missing", () => {
    for (const keys of [
      {},
      { hashflow: null },
      { hashflow: { ...fullCredential, project: null } },
    ]) {
      expect(providerAvailability(keys, [HASHFLOW_ENTRY])).toEqual([
        { id: "hashflow", enabled: false, needsKey: true },
      ]);
      const registry = buildRegistry(keys, deps, [HASHFLOW_ENTRY]);
      expect(registry.get("hashflow")).toBeNull();
      expect(registry.rules()).toEqual([]);
    }
  });
});
