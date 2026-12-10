/**
 * The swap programs Jupiter may put in the swap slot (design 3.5, H12): its aggregator program
 * with route_v2 only, the one instruction parse.ts accepts. Shared-accounts, exact-out,
 * token-ledger and attestation routes are absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { JUPITER_PROGRAM, ROUTE_V2 } from "./program";

export const JUPITER_IDL_SOURCE =
  "On-chain Anchor IDL account C88XWfp26heEmDkmfSzeXP7Fd7GQJ2j9dDTUsyiZbUTa of JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4 (instruction route_v2 = sha256('global:route_v2')[0..8]), read 2026-12-11; matches the 2026-12-10 /swap/v2/build capture";

export const JUPITER_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: JUPITER_PROGRAM,
    label: "Jupiter",
    discriminators: [{ bytes: ROUTE_V2, name: "route_v2", source: JUPITER_IDL_SOURCE }],
  },
]);
