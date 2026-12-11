import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { buildRegistry, providerAvailability, type RegistryDeps } from "../registry";
import { DFLOW_ENTRY } from "./entry";
import { DFLOW_RULES } from "./rules";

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

const credential: ProviderCredential = {
  key: secret("test-dflow-key"),
  secret: null,
  passphrase: null,
  project: null,
};

describe("DFLOW_ENTRY", () => {
  it("stays off and reports needsKey when DFLOW_API_KEY is missing", () => {
    expect(providerAvailability({}, [DFLOW_ENTRY])).toEqual([
      { id: "dflow", enabled: false, needsKey: true },
    ]);
    expect(providerAvailability({ dflow: null }, [DFLOW_ENTRY])).toEqual([
      { id: "dflow", enabled: false, needsKey: true },
    ]);
    const registry = buildRegistry({ dflow: null }, deps, [DFLOW_ENTRY]);
    expect(registry.list()).toEqual([]);
    expect(registry.get("dflow")).toBeNull();
    expect(registry.rules()).toEqual([]);
    expect(() => DFLOW_ENTRY.create(null, deps)).toThrow(/credential required/);
  });

  it("turns on with DFLOW_API_KEY and contributes DFLOW_RULES to the registry", () => {
    expect(providerAvailability({ dflow: credential }, [DFLOW_ENTRY])).toEqual([
      { id: "dflow", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry({ dflow: credential }, deps, [DFLOW_ENTRY]);
    const provider = registry.get("dflow");
    expect(provider).not.toBeNull();
    expect([provider?.id, provider?.kind, provider?.needsKey, provider?.needsWallet]).toEqual([
      "dflow",
      "aggregator",
      true,
      false,
    ]);
    expect(registry.rules()).toEqual(DFLOW_RULES);
  });
});
