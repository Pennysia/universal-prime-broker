/**
 * Registry entry for JupiterZ RFQ (wired into PROVIDER_ENTRIES by the lead).
 * Requires `JUPITERZ_API_KEY` (`credential.key`).
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { ProviderEntry } from "../registry";
import { JUPITERZ_RULES } from "./program";
import { createJupiterzProvider } from "./provider";

export const JUPITERZ_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "jupiterz" as ProviderId, // Wired into ProviderId union by lead
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("jupiterz: api key is required");
    return createJupiterzProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: JUPITERZ_RULES,
    });
  },
});
