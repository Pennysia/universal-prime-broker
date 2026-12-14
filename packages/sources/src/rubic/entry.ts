/**
 * Registry entry for Rubic Solana same-chain swap meta-aggregator (`key: "none"`).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createRubicProvider } from "./provider";

export const RUBIC_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "rubic",
  key: "none",
  create(_credential, deps) {
    return createRubicProvider({
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
