/**
 * The provider registry (design 2.4, 3.4): which providers are on, in PROVIDER_ORDER, and the
 * union of their swap program rules for the policy check. Each provider is one entry: whether
 * it needs a key (none, optional for a faster tier, or required) and how to make it. A
 * provider whose key is required but missing is off, and its availability says `needsKey`.
 * Every enabled provider must bring at least one rule, or the boot fails (fail closed).
 */
import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import type { Clock, Secret, Timers } from "@upb/core/model/runtime";
import type { Rpc, SwapProgramRule } from "@upb/solana/types";
import { createJupiterProvider } from "./jupiter/provider";
import { JUPITER_RULES } from "./jupiter/rules";
import { createRaptorProvider } from "./raptor/provider";
import { RAPTOR_RULES } from "./raptor/rules";
import { createRaydiumProvider } from "./raydium/provider";
import { RAYDIUM_RULES } from "./raydium/rules";
import type { Provider, ProviderKeys, ProviderRegistry } from "./types";

/** What providers need from the composition root; quote and build calls bring the rest. */
export interface RegistryDeps {
  clock: Clock;
  /** Pacing waits and per-call timeouts; null in tests that never wait. */
  timers: Timers | null;
  /** Read-only chain access (lookup tables for providers that return whole transactions). */
  rpc: Rpc;
}

export type KeyNeed = "none" | "optional" | "required";

export interface ProviderEntry {
  id: ProviderId;
  /** none: keyless; optional: keyless with a keyed tier; required: off without a key. */
  key: KeyNeed;
  create(key: Secret | null, deps: RegistryDeps): Provider;
}

export const PROVIDER_ENTRIES: readonly ProviderEntry[] = Object.freeze([
  {
    id: "jupiter",
    key: "optional",
    create: (key, deps) =>
      createJupiterProvider({ key, clock: deps.clock, timers: deps.timers, rules: JUPITER_RULES }),
  },
  {
    id: "raptor",
    key: "none",
    create: (_key, deps) =>
      createRaptorProvider({ clock: deps.clock, timers: deps.timers, rules: RAPTOR_RULES }),
  },
  {
    id: "raydium",
    key: "none",
    create: (_key, deps) =>
      createRaydiumProvider({
        clock: deps.clock,
        timers: deps.timers,
        rpc: deps.rpc,
        rules: RAYDIUM_RULES,
      }),
  },
]);

export interface ProviderAvailability {
  id: ProviderId;
  enabled: boolean;
  /** True only for a provider that is off because its required key is missing. */
  needsKey: boolean;
}

function keyOf(id: ProviderId, keys: ProviderKeys): Secret | null {
  const all: Partial<Record<ProviderId, Secret | null>> = keys;
  return all[id] ?? null;
}

const orderOf = (id: ProviderId) => PROVIDER_ORDER.indexOf(id);

function sorted(entries: readonly ProviderEntry[]): ProviderEntry[] {
  const seen = new Set<ProviderId>();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new Error(`providers: ${entry.id} is listed twice`);
    seen.add(entry.id);
  }
  return [...entries].sort((a, b) => orderOf(a.id) - orderOf(b.id));
}

/** Every listed provider, on or off, in PROVIDER_ORDER. */
export function providerAvailability(
  keys: ProviderKeys,
  entries: readonly ProviderEntry[] = PROVIDER_ENTRIES,
): ProviderAvailability[] {
  return sorted(entries).map((entry) => {
    const missing = entry.key === "required" && keyOf(entry.id, keys) === null;
    return { id: entry.id, enabled: !missing, needsKey: missing };
  });
}

export function buildRegistry(
  keys: ProviderKeys,
  deps: RegistryDeps,
  entries: readonly ProviderEntry[] = PROVIDER_ENTRIES,
): ProviderRegistry {
  const enabled = new Set(
    providerAvailability(keys, entries)
      .filter((a) => a.enabled)
      .map((a) => a.id),
  );
  const providers: readonly Provider[] = Object.freeze(
    sorted(entries)
      .filter((entry) => enabled.has(entry.id))
      .map((entry) => {
        const provider = entry.create(keyOf(entry.id, keys), deps);
        if (provider.id !== entry.id) throw new Error(`providers: ${entry.id} made ${provider.id}`);
        if (provider.rules.length === 0) throw new Error(`providers: ${entry.id} has no rules`);
        return provider;
      }),
  );
  const rules: readonly SwapProgramRule[] = Object.freeze(providers.flatMap((p) => p.rules));
  return {
    list: () => providers,
    get: (id) => providers.find((p) => p.id === id) ?? null,
    rules: () => rules,
  };
}

/**
 * The registry the server runs. Providers pace on the injected clock and timers, so without
 * `deps` this throws the scaffold's `not_implemented:` marker and the server keeps its
 * fail-closed stand-in until the composition root passes them.
 */
export function createProviderRegistry(keys: ProviderKeys, deps?: RegistryDeps): ProviderRegistry {
  if (deps === undefined) {
    throw new Error("not_implemented: createProviderRegistry needs { clock, timers, rpc }");
  }
  return buildRegistry(keys, deps);
}
