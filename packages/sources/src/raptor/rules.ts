/**
 * The swap programs Raptor may put in the swap slot (design 3.5, H12): its router with `swap`
 * only, the one instruction instructions.ts accepts. `jit_swap` must be the last top-level
 * instruction, after which our guard could not run, so it is absent on purpose.
 */
import type { SwapProgramRule } from "@upb/solana/types";
import { RAPTOR_PROGRAM, SWAP } from "./program";

export const RAPTOR_IDL_SOURCE =
  "On-chain Anchor IDL (raptor_v1) account BCFHzqBw2QhHv9cBJx8akV4xsrKbzyXqVKfDFSt5PCkV of RaptorD5ojtsqDDtJeRsunPLg6GvLYNnwKJWxYE4m87 (instruction swap = sha256('global:swap')[0..8]), read 2026-12-11; matches the 2026-12-10 /swap-instructions capture";

export const RAPTOR_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: RAPTOR_PROGRAM,
    label: "Raptor",
    discriminators: [{ bytes: SWAP, name: "swap", source: RAPTOR_IDL_SOURCE }],
  },
]);
