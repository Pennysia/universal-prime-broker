/**
 * Registry entry for the Hashflow provider (wired into PROVIDER_ENTRIES by the lead).
 * Requires both `HASHFLOW_API_KEY` (`key`) and `HASHFLOW_SOURCE` (`project`).
 */
import type { ProviderEntry } from "../registry";
import { createHashflowProvider } from "./provider";
import { HASHFLOW_RULES } from "./rules";

export const HASHFLOW_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "hashflow",
  key: "required",
  parts: ["project"] as const,
  create(credential, deps) {
    if (credential === null || credential.project === null) {
      throw new Error("hashflow: key and source (project) are required");
    }
    return createHashflowProvider({
      key: credential.key,
      source: credential.project,
      clock: deps.clock,
      timers: deps.timers,
      rules: HASHFLOW_RULES,
    });
  },
});
