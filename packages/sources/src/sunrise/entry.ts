/**
 * Registry entry for Sunrise (wired into PROVIDER_ENTRIES by the lead).
 * Requires `SUNRISE_API_KEY` (`credential.key`).
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { ProviderEntry } from "../registry";
import { SUNRISE_RULES } from "./program";
import { createSunriseProvider } from "./provider";

export const SUNRISE_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "sunrise" as ProviderId, // Wired into ProviderId union by lead
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("sunrise: api key is required");
    return createSunriseProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: SUNRISE_RULES,
    });
  },
});
