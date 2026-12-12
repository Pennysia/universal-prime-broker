import { address } from "@solana/kit";
import { PROVIDER_ORDER } from "@upb/core/model/offer";
import type { ProviderCredential, Secret } from "@upb/core/model/runtime";
import { DIRECT_AMM_RULES } from "@upb/solana/amm/registry";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import { BINANCE_RULES } from "./binance/rules";
import { BITGET_RULES } from "./bitget/rules";
import { DELORA_RULES } from "./delora/program";
import { DFLOW_RULES } from "./dflow/rules";
import { HASHFLOW_RULES } from "./hashflow/rules";
import { JUPITER_RULES } from "./jupiter/rules";
import { JUPITERZ_RULES } from "./jupiterz/program";
import { LIQUIDMESH_RULES } from "./liquidmesh/rules";
import { OKX_RULES } from "./okx/rules";
import { ONEINCH_RULES } from "./oneinch/program";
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
import { SUNRISE_RULES } from "./sunrise/program";
import { TITAN_RULES } from "./titan/rules";
import type { Provider } from "./types";
import { ATOMIC_ROUTER_RULES } from "./v0-extract";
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

// RFC 8032 Section 7.1 Test Vector 1 seed (public test vector for LiquidMesh Ed25519 signing).
const TEST_ED25519_SEED = Buffer.from(
  "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
  "hex",
).toString("base64url");

const keyed: ProviderEntry = { id: "dflow", key: "required", create: () => fake("dflow") };
const keylessEntries = PROVIDER_ENTRIES.filter((e) => e.key !== "required");

describe("createProviderRegistry", () => {
  it("serves keyless providers in provider order with their rules", () => {
    const registry = createProviderRegistry(keyless, deps);
    expect(registry.list().map((p) => [p.id, p.kind, p.needsKey, p.needsWallet])).toEqual([
      ["jupiter", "aggregator", false, false],
      ["raptor", "aggregator", false, false],
      ["raydium", "aggregator", false, false],
      ["lifi", "aggregator", false, false],
      ["relay", "intent", false, false],
      ["debridge", "intent", false, false],
      ["direct_amm", "amm", false, false],
    ]);
    expect(registry.get("raptor")?.id).toBe("raptor");
    expect(registry.get("lifi")?.id).toBe("lifi");
    expect(registry.get("relay")?.id).toBe("relay");
    expect(registry.get("debridge")?.id).toBe("debridge");
    expect(registry.get("direct_amm")?.id).toBe("direct_amm");
    expect(registry.get("zerox")).toBeNull();
    expect(registry.rules()).toEqual([
      ...JUPITER_RULES,
      ...RAPTOR_RULES,
      ...RAYDIUM_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...DIRECT_AMM_RULES,
    ]);
  });

  it("takes an optional Jupiter key without changing what is enabled", () => {
    const registry = createProviderRegistry({ jupiter: credential("k") }, deps);
    expect(registry.list().map((p) => p.id)).toEqual([
      "jupiter",
      "raptor",
      "raydium",
      "lifi",
      "relay",
      "debridge",
      "direct_amm",
    ]);
  });

  it("stays on the fail-closed stand-in until the composition root passes its deps", () => {
    expect(() => createProviderRegistry(keyless)).toThrow(/^not_implemented:/);
  });

  it("lists all 19 providers: keyless enabled and keyed as needsKey without credentials", () => {
    expect(PROVIDER_ENTRIES.map((e) => e.id)).toEqual(PROVIDER_ORDER);
    expect(providerAvailability(keyless)).toEqual([
      { id: "jupiter", enabled: true, needsKey: false },
      { id: "raptor", enabled: true, needsKey: false },
      { id: "raydium", enabled: true, needsKey: false },
      { id: "zerox", enabled: false, needsKey: true },
      { id: "titan", enabled: false, needsKey: true },
      { id: "okx", enabled: false, needsKey: true },
      { id: "dflow", enabled: false, needsKey: true },
      { id: "bitget", enabled: false, needsKey: true },
      { id: "binance", enabled: false, needsKey: true },
      { id: "hashflow", enabled: false, needsKey: true },
      { id: "liquidmesh", enabled: false, needsKey: true },
      { id: "jupiterz", enabled: false, needsKey: true },
      { id: "oneinch", enabled: false, needsKey: true },
      { id: "delora", enabled: false, needsKey: true },
      { id: "sunrise", enabled: false, needsKey: true },
      { id: "lifi", enabled: true, needsKey: false },
      { id: "relay", enabled: true, needsKey: false },
      { id: "debridge", enabled: true, needsKey: false },
      { id: "direct_amm", enabled: true, needsKey: false },
    ]);
  });

  it("enables all 19 providers in PROVIDER_ORDER when every credential is complete", () => {
    const keys = {
      jupiter: null,
      zerox: credential("0x"),
      titan: credential("ti"),
      okx: { ...credential("ok"), secret: secret("s"), passphrase: secret("p") },
      dflow: credential("df"),
      bitget: { ...credential("bg"), secret: secret("s") },
      binance: { ...credential("bn"), secret: secret("s") },
      hashflow: { ...credential("hf"), project: "upb" },
      liquidmesh: { ...credential("lm"), secret: secret(TEST_ED25519_SEED) },
      jupiterz: credential("jz"),
      oneinch: credential("1i"),
      delora: { ...credential("dl"), project: "pennysia" },
      sunrise: credential("sr"),
      lifi: credential("lf"),
      relay: credential("rl"),
    };
    const registry = createProviderRegistry(keys, deps);
    expect(registry.list().map((p) => p.id)).toEqual(PROVIDER_ORDER);
    expect(registry.rules()).toEqual([
      ...JUPITER_RULES,
      ...RAPTOR_RULES,
      ...RAYDIUM_RULES,
      ...ZEROX_RULES,
      ...TITAN_RULES,
      ...OKX_RULES,
      ...DFLOW_RULES,
      ...BITGET_RULES,
      ...BINANCE_RULES,
      ...HASHFLOW_RULES,
      ...LIQUIDMESH_RULES,
      ...JUPITERZ_RULES,
      ...ONEINCH_RULES,
      ...DELORA_RULES,
      ...SUNRISE_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...ATOMIC_ROUTER_RULES,
      ...DIRECT_AMM_RULES,
    ]);
  });
});

describe("buildRegistry", () => {
  it("leaves a keyed provider without its key off and says it needs one", () => {
    const entries = [...keylessEntries, keyed];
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
    const entries = [keyed, ...keylessEntries];
    const keys = { jupiter: null, dflow: credential("k") };
    const registry = buildRegistry(keys, deps, entries);
    expect(registry.list().map((p) => p.id)).toEqual([
      "jupiter",
      "raptor",
      "raydium",
      "dflow",
      "lifi",
      "relay",
      "debridge",
      "direct_amm",
    ]);
    expect(registry.rules()).toContain(RULE);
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
