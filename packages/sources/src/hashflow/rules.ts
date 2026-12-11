/**
 * The swap program Hashflow may put in the swap slot (design 3.5, H12): its Solana program
 * with the single `trade` instruction only. Cross-chain (`trade_x_chain`,
 * `trade_x_chain_and_send`), pool management (`deposit`, `withdraw`, `create_pool`) and admin
 * instructions are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { HASHFLOW_PROGRAM, TRADE } from "./program";

export const HASHFLOW_IDL_SOURCE =
  "On-chain Anchor IDL account 3NgMVNnHXPGF6kN5qniMiAdRkZtmfRfAZEKAxh3DcidX of CRhtqXk98ATqo1R8gLg7qcpEMuvoPzqD5GNicPPqLMD (protocol_solana 0.1.0, instruction trade = sha256('global:trade')[0..8]), read 2026-12-11; matches mainnet trade FVwKJScJgTZCpVN2DP8Zefk8cm4DVvq5G5XFGsbd8y6NpfwzJsrfhdFSC1tA5A6BuoERNwoAuajA3uSL3tUM7iv";

export const HASHFLOW_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: HASHFLOW_PROGRAM,
    label: "Hashflow",
    discriminators: [{ bytes: TRADE, name: "trade", source: HASHFLOW_IDL_SOURCE }],
  },
]);
