/**
 * Registry entry for Delora (wired into PROVIDER_ENTRIES by the lead).
 * Requires `DELORA_API_KEY` (`credential.key`) and `DELORA_PROJECT_ID` (`credential.project`).
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { ProviderEntry } from "../registry";
import { DELORA_RULES } from "./program";
import { createDeloraProvider } from "./provider";

export const DELORA_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "delora" as ProviderId, // Wired into ProviderId union by lead
  key: "required",
  parts: ["project"] as const,
  create(credential, deps) {
    if (credential === null || credential.project === null) {
      throw new Error("delora: api key and projectId (project) are required");
    }
    return createDeloraProvider({
      key: credential.key,
      projectId: credential.project,
      clock: deps.clock,
      timers: deps.timers,
      rpc: deps.rpc,
      rules: DELORA_RULES,
    });
  },
});
