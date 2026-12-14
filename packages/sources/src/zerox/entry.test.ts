import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { DIRECT_VENUE_IDS } from "../direct/entries";
import {
  buildRegistry,
  PROVIDER_ENTRIES,
  providerAvailability,
  type RegistryDeps,
} from "../registry";
import { ZEROX_ENTRY } from "./entry";
import { ZEROX_RULES } from "./rules";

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
  key: secret("test-0x-key"),
  secret: null,
  passphrase: null,
  project: null,
};

describe("ZEROX_ENTRY", () => {
  it("stays off and reports needsKey when ZEROX_API_KEY is missing", () => {
    expect(providerAvailability({}, [ZEROX_ENTRY])).toEqual([
      { id: "zerox", enabled: false, needsKey: true },
    ]);
    expect(providerAvailability({ zerox: null }, [ZEROX_ENTRY])).toEqual([
      { id: "zerox", enabled: false, needsKey: true },
    ]);
    const registry = buildRegistry({ zerox: null }, deps, [ZEROX_ENTRY]);
    expect(registry.list()).toEqual([]);
    expect(registry.get("zerox")).toBeNull();
    expect(registry.rules()).toEqual([]);
  });

  it("turns on with its key and contributes ZEROX_RULES to the registry", () => {
    expect(providerAvailability({ zerox: credential }, [ZEROX_ENTRY])).toEqual([
      { id: "zerox", enabled: true, needsKey: false },
    ]);
    const registry = buildRegistry({ zerox: credential }, deps, [ZEROX_ENTRY]);
    const provider = registry.get("zerox");
    expect(provider).not.toBeNull();
    expect([provider?.id, provider?.kind, provider?.needsKey, provider?.needsWallet]).toEqual([
      "zerox",
      "aggregator",
      true,
      false,
    ]);
    expect(registry.rules()).toEqual(ZEROX_RULES);
  });

  it("slots in PROVIDER_ORDER alongside the built-in entries", () => {
    const registry = buildRegistry({ jupiter: null, zerox: credential }, deps, PROVIDER_ENTRIES);
    expect(registry.list().map((p) => p.id)).toEqual([
      "jupiter",
      "raptor",
      "raydium",
      "zerox",
      "lifi",
      "relay",
      "debridge",
      "rubic",
      ...DIRECT_VENUE_IDS,
    ]);
    expect(registry.rules()).toContainEqual(ZEROX_RULES[0]);
  });
});
