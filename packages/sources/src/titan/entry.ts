/**
 * Registry entry for Titan (wired into `packages/sources/src/registry.ts` by the lead).
 * Requires `TITAN_API_KEY` (`credential.key`); takes no secret, passphrase or project id.
 */
import type { ProviderEntry } from "../registry";
import { createTitanProvider } from "./provider";
import { TITAN_RULES } from "./rules";

export const TITAN_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "titan",
  key: "required",
  create: (credential, deps) => {
    if (credential === null) throw new Error("titan: key is required");
    return createTitanProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rules: TITAN_RULES,
    });
  },
});
