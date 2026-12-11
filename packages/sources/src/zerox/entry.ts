/**
 * Registry entry for the 0x Solana provider: requires `ZEROX_API_KEY` (`credential.key`, no
 * additional credential parts). Wired into `PROVIDER_ENTRIES` by the lead.
 */
import type { ProviderEntry } from "../registry";
import { createZeroxProvider } from "./provider";
import { ZEROX_RULES } from "./rules";

export const ZEROX_ENTRY: ProviderEntry = {
  id: "zerox",
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("zerox: credential required");
    return createZeroxProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rules: ZEROX_RULES,
    });
  },
};
