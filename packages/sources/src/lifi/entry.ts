/**
 * Registry entry for LI.FI Solana meta-aggregator (`key: "optional"`).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createLifiProvider } from "./provider";

export const LIFI_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "lifi",
  key: "optional",
  create(credential, deps) {
    return createLifiProvider({
      key: credential?.key ?? null,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
