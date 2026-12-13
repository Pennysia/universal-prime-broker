/**
 * Unified registry of direct on-chain Solana AMM program allowlist rules and venue metadata.
 * Every program entry carries an explicit provenance URL and verification date.
 */
import type { Address } from "@solana/kit";
import type { SwapProgramRule } from "../types";
import {
  BONDING_PROGRAM_RULES,
  DOOAR_PROGRAM,
  METADAO_AMM_PROGRAM,
  METEORA_DAMM_V1_PROGRAM,
  OMNIPAIR_PROGRAM,
  PUMPFUN_PROGRAM,
} from "./bonding";
import { CLMM_PROGRAM_RULES, ORCA_WHIRLPOOL_PROGRAM, RAYDIUM_CLMM_PROGRAM } from "./clmm";
import {
  BYREAL_CLMM_PROGRAM,
  CLMM_EXTRA_PROGRAM_RULES,
  PANCAKESWAP_CLMM_PROGRAM,
} from "./clmm-extra";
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
import {
  ARCHER_PROGRAM,
  DERIVERSE_PROGRAM,
  SPL_STAKE_POOL_PROGRAM,
  STAKE_CLOB_PROGRAM_RULES,
} from "./stake-clob";
import type { AmmPoolMeta, AmmVenueId } from "./types";

/** Union of all 22 direct on-chain Solana AMM SwapProgramRule allowlist entries. */
export const DIRECT_AMM_RULES: readonly SwapProgramRule[] = [
  ...CPMM_PROGRAM_RULES,
  ...BONDING_PROGRAM_RULES,
  ...CLMM_PROGRAM_RULES,
  ...CLMM_EXTRA_PROGRAM_RULES,
  ...DLMM_PROGRAM_RULES,
  ...STABLESWAP_PROGRAM_RULES,
  ...ORDERBOOK_PROGRAM_RULES,
  ...STAKE_CLOB_PROGRAM_RULES,
];

/** Complete metadata table for all 22 supported direct on-chain AMM venues. */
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
    venue: "meteora-damm-v1",
    family: "cpmm",
    label: "Meteora DAMM v1",
    program: METEORA_DAMM_V1_PROGRAM,
    source: "https://github.com/MeteoraAg/dynamic-amm-sdk (2026-12-13)",
  },
  {
    venue: "dooar",
    family: "cpmm",
    label: "DOOAR V2",
    program: DOOAR_PROGRAM,
    source: "https://github.com/solana-labs/solana-program-library (2026-12-13)",
  },
  {
    venue: "omnipair",
    family: "cpmm",
    label: "Omnipair",
    program: OMNIPAIR_PROGRAM,
    source: "https://github.com/omnipair/omnipair-rs (2026-12-13)",
  },
  {
    venue: "pumpfun",
    family: "cpmm",
    label: "pump.fun",
    program: PUMPFUN_PROGRAM,
    source: "https://github.com/pump-fun/pump-public-docs (2026-12-13)",
  },
  {
    venue: "metadao",
    family: "cpmm",
    label: "MetaDAO Futarchy AMM",
    program: METADAO_AMM_PROGRAM,
    source: "https://github.com/metaDAOproject/programs (2026-12-13)",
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
    venue: "pancakeswap",
    family: "clmm",
    label: "PancakeSwap CLMM",
    program: PANCAKESWAP_CLMM_PROGRAM,
    source: "https://github.com/pancakeswap/pancake-solana-clmm (2026-12-13)",
  },
  {
    venue: "byreal",
    family: "clmm",
    label: "Byreal CLMM",
    program: BYREAL_CLMM_PROGRAM,
    source: "https://github.com/byreal-io/byreal-clmm (2026-12-13)",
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
    venue: "sanctum",
    family: "stableswap",
    label: "Sanctum / SPL Stake Pool",
    program: SPL_STAKE_POOL_PROGRAM,
    source: "https://github.com/solana-program/stake-pool (2026-12-13)",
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
    venue: "archer",
    family: "orderbook",
    label: "Archer Exchange",
    program: ARCHER_PROGRAM,
    source: "https://github.com/ballista-tech/archer-sdk (2026-12-13)",
  },
  {
    venue: "deriverse",
    family: "orderbook",
    label: "Deriverse",
    program: DERIVERSE_PROGRAM,
    source: "https://github.com/jup-ag/deriverse-sdk (2026-12-13)",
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
