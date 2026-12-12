/**
 * Registry entry for Relay.link (optional `RELAY_API_KEY` for higher rate limits).
 */
import type { ProviderEntry } from "../registry";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { createRelayProvider } from "./provider";

export const RELAY_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "relay",
  key: "optional",
  create(credential, deps) {
    return createRelayProvider({
      key: credential?.key ?? null,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: ATOMIC_ROUTER_RULES,
    });
  },
});
