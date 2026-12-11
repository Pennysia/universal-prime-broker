/**
 * The swap program and discriminators OKX may put in the swap slot (design 3.5, H12):
 * OKX's Solana DEX router with its five direct exact-in swap instructions only.
 * Non-swap instructions (claim*, create_*, *_token_ledger, wrap_unwrap*), token-ledger swaps,
 * receiver-override swaps, swap_tob_v2 (non-optional writable commission accounts), and
 * consumer swap_toc* instructions are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { OKX_ALLOWED_SWAPS, OKX_IDL_ACCOUNT, OKX_ROUTER_PROGRAM } from "./program";

export const OKX_IDL_SOURCE = `On-chain Anchor IDL account ${OKX_IDL_ACCOUNT} of ${OKX_ROUTER_PROGRAM} (OKX DEX Router, https://web3.okx.com/onchainos/dev-docs/trade/dex-smart-contract), read 2026-12-11`;

export const OKX_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: OKX_ROUTER_PROGRAM,
    label: "OKX",
    discriminators: OKX_ALLOWED_SWAPS.map((spec) => ({
      bytes: spec.bytes,
      name: spec.name,
      source: `${OKX_IDL_SOURCE}; sha256('global:${spec.name}')[0..8]`,
    })),
  },
]);
