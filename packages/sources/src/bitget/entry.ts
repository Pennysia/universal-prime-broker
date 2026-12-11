/**
 * Registry entry for Bitget Wallet (lead wires this into registry.ts).
 * Requires API key (`BITGET_API_KEY`) and API secret (`BITGET_API_SECRET`).
 */
import type { ProviderEntry } from "../registry";
import { createBitgetProvider } from "./provider";
import { BITGET_RULES } from "./rules";

export const BITGET_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "bitget",
  key: "required",
  parts: ["secret"],
  create(credential, deps) {
    if (credential === null || credential.secret === null) {
      throw new Error("bitget: key and secret are required");
    }
    return createBitgetProvider({
      credentials: {
        key: credential.key,
        secret: credential.secret,
      },
      clock: deps.clock,
      timers: deps.timers,
      rules: BITGET_RULES,
    });
  },
});
