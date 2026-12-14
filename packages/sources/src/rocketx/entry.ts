/**
 * Registry entry for RocketX Solana DEX aggregator (`key: "required"`).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createRocketxProvider } from "./provider";

export const ROCKETX_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "rocketx",
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("rocketx: missing ROCKETX_API_KEY");
    return createRocketxProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
