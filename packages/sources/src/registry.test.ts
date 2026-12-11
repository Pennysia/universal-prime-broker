import { address } from "@solana/kit";
import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { HASHFLOW_RULES } from "./hashflow/rules";
import { JUPITER_RULES } from "./jupiter/rules";
import { OKX_RULES } from "./okx/rules";
import { RAPTOR_RULES } from "./raptor/rules";
import { RAYDIUM_RULES } from "./raydium/rules";
import {
  buildRegistry,
  createProviderRegistry,
  PROVIDER_ENTRIES,
  type ProviderEntry,
  providerAvailability,
  type RegistryDeps,
} from "./registry";
import { TITAN_RULES } from "./titan/rules";
import type { Provider } from "./types";
import { ZEROX_RULES } from "./zerox/rules";

/** Providers never read the chain at construction; any call here is a test failure. */
const rpc = new Proxy({} as Rpc, {
  get: (_target, method) => () => {
    throw new Error(`unexpected rpc.${String(method)}`);
  },
});
const deps: RegistryDeps = { clock: fixedClock(), timers: null, rpc };
const keyless = { jupiter: null };
const credential = (key: string): ProviderCredential => ({
  key: secret(key),
  secret: null,
  passphrase: null,
  project: null,
});
const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const RULE: SwapProgramRule = {
  program: address("11111111111111111111111111111111"),
  label: "Test",
  discriminators: [{ bytes: new Uint8Array([1]), name: "swap", source: "test" }],
};

function fake(id: Provider["id"], rules: readonly SwapProgramRule[] = [RULE]): Provider {
  return {
    id,
    kind: "aggregator",
    needsKey: true,
    needsWallet: false,
    rules,
    quote: async () => ({ ok: false, status: "unavailable" }),
    build: async () => ({ ok: false, status: "unavailable" }),
  };
}

const keyed: ProviderEntry = { id: "dflow", key: "required", create: () => fake("dflow") };

describe("createProviderRegistry", () => {
  it("serves Jupiter, Raptor and Raydium keyless, in provider order, with their rules", () => {
    const registry = createProviderRegistry(keyless, deps);
    expect(registry.list().map((p) => [p.id, p.kind, p.needsKey, p.needsWallet])).toEqual([
      ["jupiter", "aggregator", false, false],
      ["raptor", "aggregator", false, false],
      ["raydium", "aggregator", false, false],
    ]);
    expect(registry.get("raptor")?.id).toBe("raptor");
    expect(registry.get("zerox")).toBeNull();
    expect(registry.rules()).toEqual([...JUPITER_RULES, ...RAPTOR_RULES, ...RAYDIUM_RULES]);
  });

  it("takes an optional Jupiter key without changing what is enabled", () => {
    const registry = createProviderRegistry({ jupiter: credential("k") }, deps);
    expect(registry.list().map((p) => p.id)).toEqual(["jupiter", "raptor", "raydium"]);
  });

  it("stays on the fail-closed stand-in until the composition root passes its deps", () => {
    expect(() => createProviderRegistry(keyless)).toThrow(/^not_implemented:/);
  });

  it("lists keyless entries enabled and keyed entries as needsKey without credentials", () => {
    expect(providerAvailability(keyless)).toEqual([
      { id: "jupiter", enabled: true, needsKey: false },
      { id: "raptor", enabled: true, needsKey: false },
      { id: "raydium", enabled: true, needsKey: false },
      { id: "zerox", enabled: false, needsKey: true },
      { id: "titan", enabled: false, needsKey: true },
      { id: "okx", enabled: false, needsKey: true },
      { id: "hashflow", enabled: false, needsKey: true },
    ]);
  });

  it("enables wired keyed providers in PROVIDER_ORDER when their credentials are complete", () => {
    const keys = {
      jupiter: null,
      zerox: credential("0x"),
      titan: credential("ti"),
      okx: { ...credential("ok"), secret: secret("s"), passphrase: secret("p") },
      hashflow: { ...credential("hf"), project: "upb" },
    };
    const registry = createProviderRegistry(keys, deps);
    expect(registry.list().map((p) => p.id)).toEqual([
      "jupiter",
      "raptor",
      "raydium",
      "zerox",
      "titan",
      "okx",
      "hashflow",
    ]);
    expect(registry.rules()).toEqual([
      ...JUPITER_RULES,
      ...RAPTOR_RULES,
      ...RAYDIUM_RULES,
      ...ZEROX_RULES,
      ...TITAN_RULES,
      ...OKX_RULES,
      ...HASHFLOW_RULES,
    ]);
  });
});

describe("buildRegistry", () => {
  it("leaves a keyed provider without its key off and says it needs one", () => {
    const entries = [...PROVIDER_ENTRIES, keyed];
    expect(providerAvailability(keyless, entries).find((a) => a.id === "dflow")).toEqual({
      id: "dflow",
      enabled: false,
      needsKey: true,
    });
    const registry = buildRegistry(keyless, deps, entries);
    expect(registry.get("dflow")).toBeNull();
    expect(registry.rules()).not.toContain(RULE);
  });

  it("turns a keyed provider on when its key is set and adds its rules", () => {
    const entries = [keyed, ...PROVIDER_ENTRIES];
    const keys = { jupiter: null, dflow: credential("k") };
    const registry = buildRegistry(keys, deps, entries);
    expect(registry.list().map((p) => p.id)).toEqual(["jupiter", "raptor", "raydium", "dflow"]);
    expect(registry.rules().at(-1)).toBe(RULE);
  });

  it("keeps a provider off until every part its key needs is set", () => {
    const signed: ProviderEntry = { ...keyed, parts: ["secret"] };
    const half = { dflow: credential("k") };
    expect(providerAvailability(half, [signed])).toEqual([
      { id: "dflow", enabled: false, needsKey: true },
    ]);
    const whole = { dflow: { ...credential("k"), secret: secret("s") } };
    expect(buildRegistry(whole, deps, [signed]).get("dflow")?.id).toBe("dflow");
  });

  it("refuses a provider without rules, a mismatched id and a duplicate entry", () => {
    const bare: ProviderEntry = { id: "raydium", key: "none", create: () => fake("raydium", []) };
    expect(() => buildRegistry(keyless, deps, [bare])).toThrow(/no rules/);
    const wrong: ProviderEntry = { id: "raydium", key: "none", create: () => fake("raptor") };
    expect(() => buildRegistry(keyless, deps, [wrong])).toThrow(/made raptor/);
    expect(() => buildRegistry(keyless, deps, [keyed, keyed])).toThrow(/twice/);
  });

  it("freezes what it serves", () => {
    const registry = buildRegistry(keyless, deps);
    expect(Object.isFrozen(registry.list())).toBe(true);
    expect(Object.isFrozen(registry.rules())).toBe(true);
  });
});
