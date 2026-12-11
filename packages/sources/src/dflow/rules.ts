/**
 * Swap program allowlist for DFlow (design 3.5, H12): DFlow Aggregator v4 (`swap_orchestrator`)
 * with `swap` and `swap2` only. Destination-override, native-SOL-unwrap, wrap/unwrap, fee, and
 * sponsor instructions on the same program are excluded on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { DFLOW_PROGRAM, DFLOW_SWAP, DFLOW_SWAP2 } from "./program";

export const DFLOW_IDL_SOURCE =
  "On-chain Anchor IDL account Cp2dCjxCWdktak2JiSrh87X6sz31EnDVKoTGtsHJvhYq of DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH (read 2026-12-11; swap2 confirmed on finalized mainnet tx 4NkWv5gVVXN1NmKX1M1U5VEKwLCRgrzL5bNwBkhga1xGtiCW9ypQXFWNnvbgfQhDDkPyy5bGBGos45PBdZKuM7aF)";

export const DFLOW_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: DFLOW_PROGRAM,
    label: "DFlow",
    discriminators: [
      {
        bytes: DFLOW_SWAP,
        name: "swap",
        source: `${DFLOW_IDL_SOURCE}; sha256('global:swap')[0..8]`,
      },
      {
        bytes: DFLOW_SWAP2,
        name: "swap2",
        source: `${DFLOW_IDL_SOURCE}; sha256('global:swap2')[0..8]`,
      },
    ],
  },
]);
