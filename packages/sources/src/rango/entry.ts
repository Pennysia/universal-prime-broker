/**
 * Registry entry for Rango Exchange Solana swap meta-aggregator (`key: "required"`).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createRangoProvider } from "./provider";

export const RANGO_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "rango",
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("rango: missing RANGO_API_KEY");
    return createRangoProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
