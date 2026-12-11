/**
 * Registry entry for the DFlow Trading API provider: requires `DFLOW_API_KEY` (`credential.key`,
 * no additional credential parts). Wired into `PROVIDER_ENTRIES` by the lead.
 */
import type { ProviderEntry } from "../registry";
import { createDflowProvider } from "./provider";
import { DFLOW_RULES } from "./rules";

export const DFLOW_ENTRY: ProviderEntry = {
  id: "dflow",
  key: "required",
  create(credential, deps) {
    if (credential === null) throw new Error("dflow: credential required");
    return createDflowProvider({
      key: credential.key,
      clock: deps.clock,
      timers: deps.timers,
      rules: DFLOW_RULES,
    });
  },
};
