/**
 * Unified registry of direct on-chain Solana AMM program allowlist rules and venue metadata.
 * Every program entry carries an explicit provenance URL and verification date.
 */
import type { Address } from "@solana/kit";
import type { SwapProgramRule } from "../types";
import { CLMM_PROGRAM_RULES, ORCA_WHIRLPOOL_PROGRAM, RAYDIUM_CLMM_PROGRAM } from "./clmm";
import {
  CPMM_PROGRAM_RULES,
  METEORA_DAMM_V2_PROGRAM,
  PUMPSWAP_PROGRAM,
  RAYDIUM_AMM_V4_PROGRAM,
  RAYDIUM_CPMM_PROGRAM,
} from "./cpmm";
import { DLMM_PROGRAM_RULES, METEORA_DBC_PROGRAM, METEORA_DLMM_PROGRAM } from "./dlmm";
import { MANIFEST_PROGRAM, ORDERBOOK_PROGRAM_RULES, RAYDIUM_LAUNCHLAB_PROGRAM } from "./orderbook";
import { SABER_PROGRAM, SANCTUM_INFINITY_PROGRAM, STABLESWAP_PROGRAM_RULES } from "./stableswap";
import type { AmmPoolMeta, AmmVenueId } from "./types";

/** Union of all direct on-chain Solana AMM SwapProgramRule allowlist entries. */
export const DIRECT_AMM_RULES: readonly SwapProgramRule[] = [
  ...CPMM_PROGRAM_RULES,
  ...CLMM_PROGRAM_RULES,
  ...DLMM_PROGRAM_RULES,
  ...STABLESWAP_PROGRAM_RULES,
  ...ORDERBOOK_PROGRAM_RULES,
];

/** Complete metadata table for every supported direct on-chain AMM venue. */
export const DIRECT_AMM_VENUES: readonly AmmPoolMeta[] = [
  {
    venue: "raydium-cpmm",
    family: "cpmm",
    label: "Raydium CPMM",
    program: RAYDIUM_CPMM_PROGRAM,
    source: "https://github.com/raydium-io/raydium-cp-swap (2026-12-11)",
  },
  {
    venue: "raydium-amm-v4",
    family: "cpmm",
    label: "Raydium AMM v4",
    program: RAYDIUM_AMM_V4_PROGRAM,
    source: "https://github.com/raydium-io/raydium-amm (2026-12-11)",
  },
  {
    venue: "pumpswap",
    family: "cpmm",
    label: "PumpSwap",
    program: PUMPSWAP_PROGRAM,
    source: "https://github.com/pump-fun/pump-public-docs (2026-12-11)",
  },
  {
    venue: "meteora-damm-v2",
    family: "cpmm",
    label: "Meteora DAMM v2",
    program: METEORA_DAMM_V2_PROGRAM,
    source: "https://github.com/MeteoraAg/damm-v2 (2026-12-11)",
  },
  {
    venue: "orca-whirlpool",
    family: "clmm",
    label: "Orca Whirlpool",
    program: ORCA_WHIRLPOOL_PROGRAM,
    source: "https://github.com/orca-so/whirlpools (2026-12-11)",
  },
  {
    venue: "raydium-clmm",
    family: "clmm",
    label: "Raydium CLMM",
    program: RAYDIUM_CLMM_PROGRAM,
    source: "https://github.com/raydium-io/raydium-clmm (2026-12-11)",
  },
  {
    venue: "meteora-dlmm",
    family: "dlmm",
    label: "Meteora DLMM",
    program: METEORA_DLMM_PROGRAM,
    source: "https://github.com/MeteoraAg/dlmm-sdk (2026-12-11)",
  },
  {
    venue: "meteora-dbc",
    family: "dlmm",
    label: "Meteora DBC",
    program: METEORA_DBC_PROGRAM,
    source: "https://github.com/MeteoraAg/dynamic-bonding-curve (2026-12-11)",
  },
  {
    venue: "saber",
    family: "stableswap",
    label: "Saber StableSwap",
    program: SABER_PROGRAM,
    source: "https://github.com/saber-hq/stable-swap (2026-12-11)",
  },
  {
    venue: "sanctum-infinity",
    family: "stableswap",
    label: "Sanctum Infinity",
    program: SANCTUM_INFINITY_PROGRAM,
    source: "https://github.com/igneous-labs/S (2026-12-11)",
  },
  {
    venue: "manifest",
    family: "orderbook",
    label: "Manifest",
    program: MANIFEST_PROGRAM,
    source: "https://github.com/CKS-Systems/manifest (2026-12-11)",
  },
  {
    venue: "raydium-launchlab",
    family: "orderbook",
    label: "Raydium LaunchLab",
    program: RAYDIUM_LAUNCHLAB_PROGRAM,
    source: "https://github.com/raydium-io/raydium-idl (2026-12-11)",
  },
];

export function findAmmRule(program: Address): SwapProgramRule | null {
  return DIRECT_AMM_RULES.find((r) => r.program === program) ?? null;
}

export function findAmmVenue(venue: AmmVenueId): AmmPoolMeta | null {
  return DIRECT_AMM_VENUES.find((v) => v.venue === venue) ?? null;
}
