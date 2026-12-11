/**
 * Registry entry for Binance Wallet Web3 Trading API (lead wires this into registry.ts).
 * Requires API key and secret (`BINANCE_API_KEY` and `BINANCE_API_SECRET`).
 */
import type { ProviderEntry } from "../registry";
import { createBinanceProvider } from "./provider";
import { BINANCE_RULES } from "./rules";

export const BINANCE_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "binance",
  key: "required",
  parts: ["secret"],
  create(credential, deps) {
    if (credential === null || credential.secret === null) {
      throw new Error("binance: key and secret are required");
    }
    return createBinanceProvider({
      credentials: {
        key: credential.key,
        secret: credential.secret,
      },
      clock: deps.clock,
      timers: deps.timers,
      rules: BINANCE_RULES,
    });
  },
});
