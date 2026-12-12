/**
 * Registry entry for the Direct On-Chain Solana AMM provider (`key: "none"`, `kind: "amm"`).
 */
import { DIRECT_AMM_RULES } from "@upb/solana/amm/registry";
import type { ProviderEntry } from "../registry";
import { createDirectAmmProvider } from "./provider";

export const DIRECT_AMM_ENTRY: ProviderEntry = Object.freeze<ProviderEntry>({
  id: "direct_amm",
  key: "none",
  create(_credential, deps) {
    return createDirectAmmProvider({
      rpc: deps.rpc,
      rules: DIRECT_AMM_RULES,
    });
  },
});
