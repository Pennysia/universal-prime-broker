/**
 * The swap programs Titan may put in the swap slot (design 3.5, H12): the Titan Exchange
 * Router with SwapRouteV3's single-byte native discriminator `0x2a` only. Deprecated V2 tags
 * and non-swap instructions (including Titan Limit Orders) are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { SWAP_ROUTE_V3, TITAN_PROGRAM } from "./program";

export const TITAN_RULE_SOURCE =
  "Titan Developers Portal quote-swap reference (https://titan-exchange.gitbook.io/titan/developer-doc/developers-portal/reference/quote-swap.md) and mainnet SwapRouteV3 transactions on T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT (no on-chain Anchor IDL), verified 2026-12-11";

export const TITAN_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: TITAN_PROGRAM,
    label: "Titan",
    discriminators: [{ bytes: SWAP_ROUTE_V3, name: "swap_route_v3", source: TITAN_RULE_SOURCE }],
  },
]);
