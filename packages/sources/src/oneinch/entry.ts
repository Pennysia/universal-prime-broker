/**
 * Registry entry for 1inch Fusion on Solana (wired into PROVIDER_ENTRIES by the lead).
 * Requires `ONEINCH_API_KEY` (`credential.key`).
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { ProviderEntry } from "../registry";
import { ONEINCH_RULES } from "./program";
import { createOneinchProvider } from "./provider";

export const ONEINCH_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "oneinch" as ProviderId, // Wired into ProviderId union by lead
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("oneinch: api key is required");
    return createOneinchProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rules: ONEINCH_RULES,
    });
  },
});
