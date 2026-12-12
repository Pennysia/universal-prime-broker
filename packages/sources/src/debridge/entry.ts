/**
 * Registry entry for deBridge DLN same-chain Solana provider (`key: "none"`).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createDebridgeProvider } from "./provider";

export const DEBRIDGE_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "debridge",
  key: "none",
  create(_credential, deps) {
    return createDebridgeProvider({
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
