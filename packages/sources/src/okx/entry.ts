/**
 * Registry entry for OKX DEX (lead wires this into registry.ts).
 * Requires API key, secret and passphrase; project id is optional.
 */
import type { ProviderEntry } from "../registry";
import { createOkxProvider } from "./provider";
import { OKX_RULES } from "./rules";

export const OKX_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "okx",
  key: "required",
  parts: ["secret", "passphrase"],
  create(credential, deps) {
    if (credential === null || credential.secret === null || credential.passphrase === null) {
      throw new Error("okx: key, secret and passphrase are required");
    }
    return createOkxProvider({
      credentials: {
        key: credential.key,
        secret: credential.secret,
        passphrase: credential.passphrase,
        project: credential.project,
      },
      clock: deps.clock,
      timers: deps.timers,
      rules: OKX_RULES,
    });
  },
});
