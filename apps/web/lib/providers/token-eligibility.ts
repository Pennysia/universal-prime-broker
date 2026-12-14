/**
 * Accurate per-token Solana liquidity venue eligibility model.
 *
 * Rather than claiming every globally enabled venue supports every token, this module
 * intersects the server's live enabled provider list (`/api/v1/meta`) with each venue's
 * real protocol capabilities (token program support, LST-only routers, StableSwap pools,
 * launchpad curves, and GeckoTerminal's confirmed pool DEX for newly listed tokens).
 *
 * Note: Zero external quote calls are made here — executable quotes are fetched on demand
 * on `/t/<symbol>`.
 */
import type { ProviderId } from "@upb/core/model/offer";
import type { EnrichedToken } from "../market/catalog";
import { PROVIDER_PROFILES } from "./catalog";

export interface TokenProviderMatch {
  /** Confirmed on-chain pool venue when known (e.g. GeckoTerminal launchpad DEX). */
  readonly confirmedDex: ProviderId | null;
  /** Specialty venues specific to this token class (e.g. Sanctum for LSTs, Saber for stables). */
  readonly specialty: readonly ProviderId[];
  /** Active Solana swap aggregators & routers eligible for this token's program/class. */
  readonly aggregators: readonly ProviderId[];
  /** Active direct on-chain AMMs / CLMMs / orderbooks eligible for this token. */
  readonly directAmms: readonly ProviderId[];
  /** Ordered deduplicated list for compact logo stacks (confirmed & specialty first). */
  readonly ordered: readonly ProviderId[];
  /** Short human explanation of why these venues apply to this token. */
  readonly routingNote: string;
}

const AGGREGATORS_ALL: ReadonlySet<ProviderId> = new Set([
  "jupiter",
  "dflow",
  "titan",
  "okx",
  "raptor",
  "zerox",
  "bitget",
  "binance",
  "liquidmesh",
  "oneinch",
  "delora",
  "sunrise",
  "lifi",
  "relay",
  "debridge",
  "rubic",
  "rango",
  "rocketx",
]);

/** Aggregators with reliable Token-2022 support (e.g. xStocks, PYUSD, Token-2022 RWAs). */
const AGGREGATORS_TOKEN2022: ReadonlySet<ProviderId> = new Set([
  "jupiter",
  "dflow",
  "titan",
  "okx",
  "raptor",
  "zerox",
  "bitget",
  "binance",
  "liquidmesh",
  "lifi",
  "relay",
  "debridge",
  "rubic",
  "rango",
  "rocketx",
]);

/** Aggregators that rapidly index brand-new launchpad pools. */
const AGGREGATORS_LAUNCHPAD: ReadonlySet<ProviderId> = new Set([
  "jupiter",
  "dflow",
  "titan",
  "raptor",
  "okx",
  "bitget",
]);

const RFQ_BLUECHIP_SYMBOLS: ReadonlySet<string> = new Set([
  "SOL",
  "USDC",
  "USDT",
  "ETH",
  "cbBTC",
  "WBTC",
  "JUP",
  "BONK",
  "WIF",
  "RAY",
  "JTO",
  "PYTH",
  "JitoSOL",
  "mSOL",
]);

const RFQ_VENUES: ReadonlySet<ProviderId> = new Set(["hashflow", "jupiterz"]);

const CORE_AMMS_TOKEN2022: ReadonlySet<ProviderId> = new Set([
  "raydium",
  "raydium_cpmm",
  "raydium_clmm",
  "orca",
  "meteora_dlmm",
  "meteora_damm_v2",
]);

const CORE_AMMS_SPL: ReadonlySet<ProviderId> = new Set([
  "raydium",
  "raydium_cpmm",
  "raydium_amm",
  "raydium_clmm",
  "orca",
  "meteora_dlmm",
  "meteora_damm_v2",
  "meteora_damm_v1",
  "pancakeswap",
  "byreal",
]);

const LST_SPECIALTY: ReadonlySet<ProviderId> = new Set(["sanctum", "sanctum_infinity"]);
const STABLE_SPECIALTY: ReadonlySet<ProviderId> = new Set(["saber"]);
const MEME_SPECIALTY: ReadonlySet<ProviderId> = new Set([
  "pumpswap",
  "pumpfun",
  "launchlab",
  "meteora_dbc",
]);
const ORDERBOOK_VENUES: ReadonlySet<ProviderId> = new Set(["manifest", "archer", "deriverse"]);
const ECOSYSTEM_AMMS: ReadonlySet<ProviderId> = new Set(["dooar", "metadao", "omnipair"]);

const DEFAULT_FALLBACK: readonly ProviderId[] = ["jupiter", "raydium", "orca", "meteora_dlmm"];

const PROFILE_BY_ID = new Map(PROVIDER_PROFILES.map((p) => [p.id, p]));

/** Maps a GeckoTerminal launchpad DEX slug (e.g. `pumpswap`, `pump-fun`) to our ProviderId. */
export function matchLaunchpadDexProvider(dex: string | null): ProviderId | null {
  if (dex === null) return null;
  const k = dex.toLowerCase();
  if (k === "pumpswap") return "pumpswap";
  if (k === "pump-fun" || k === "pumpfun") return "pumpfun";
  if (k.includes("launchlab")) return "launchlab";
  if (k.includes("raydium-clmm")) return "raydium_clmm";
  if (k.includes("raydium-cpmm")) return "raydium_cpmm";
  if (k.includes("raydium")) return "raydium";
  if (k.includes("meteora-dlmm")) return "meteora_dlmm";
  if (k.includes("meteora-damm-v2")) return "meteora_damm_v2";
  if (k.includes("meteora-dbc")) return "meteora_dbc";
  if (k.includes("meteora")) return "meteora_dlmm";
  if (k.includes("orca")) return "orca";
  if (k.includes("pancakeswap")) return "pancakeswap";
  if (k.includes("byreal")) return "byreal";
  return null;
}

/** Computes the honest set of active venues eligible to route a specific token. */
export function eligibleProvidersForToken(
  token: EnrichedToken,
  activeProviders: readonly ProviderId[] | null | undefined,
): TokenProviderMatch {
  const pool = activeProviders && activeProviders.length > 0 ? activeProviders : DEFAULT_FALLBACK;
  const enabled = new Set<ProviderId>(pool);
  const isT22 = token.program === "token-2022";

  // 1. Newly listed launchpad pools: only the confirmed pool DEX + launchpad-capable aggregators.
  if (token.launchpad != null) {
    const confirmedDex = matchLaunchpadDexProvider(token.launchpad.dex);
    const directAmms: ProviderId[] =
      confirmedDex !== null && enabled.has(confirmedDex) ? [confirmedDex] : [];
    const aggregators = pool.filter((id) => AGGREGATORS_LAUNCHPAD.has(id));
    const ordered = [...directAmms, ...aggregators];
    return {
      confirmedDex: directAmms[0] ?? null,
      specialty: [],
      aggregators,
      directAmms,
      ordered,
      routingNote:
        directAmms.length > 0
          ? `Confirmed live pool on ${PROFILE_BY_ID.get(directAmms[0] as ProviderId)?.name ?? directAmms[0]}, plus Solana aggregators that route newly launched pools.`
          : "New launchpad pool routed through Solana aggregators.",
    };
  }

  const specialty: ProviderId[] = [];
  const aggregators: ProviderId[] = [];
  const directAmms: ProviderId[] = [];
  const isLstOrSol = token.category === "lst" || token.symbol === "SOL";
  const isStableOrWrapped = token.category === "stable" || token.category === "wrapped";
  const isRwa =
    token.category === "stock" || token.category === "fund" || token.category === "commodity";
  const isBlueChip = RFQ_BLUECHIP_SYMBOLS.has(token.symbol);

  for (const id of pool) {
    if (isLstOrSol && !isT22 && LST_SPECIALTY.has(id)) {
      specialty.push(id);
      continue;
    }
    if (isStableOrWrapped && !isT22 && STABLE_SPECIALTY.has(id)) {
      specialty.push(id);
      continue;
    }
    if (token.category === "meme" && MEME_SPECIALTY.has(id)) {
      specialty.push(id);
      continue;
    }
    if (RFQ_VENUES.has(id)) {
      if (isBlueChip && !isT22) aggregators.push(id);
      continue;
    }
    if (isT22 ? AGGREGATORS_TOKEN2022.has(id) : AGGREGATORS_ALL.has(id)) {
      aggregators.push(id);
      continue;
    }
    if (isT22 ? CORE_AMMS_TOKEN2022.has(id) : CORE_AMMS_SPL.has(id)) {
      directAmms.push(id);
      continue;
    }
    if (!isT22 && !isRwa && token.category !== "meme" && ORDERBOOK_VENUES.has(id)) {
      directAmms.push(id);
      continue;
    }
    if (
      !isT22 &&
      !isRwa &&
      (token.category === "token" || token.category === "stable") &&
      ECOSYSTEM_AMMS.has(id)
    ) {
      directAmms.push(id);
    }
  }

  // Show specialty venues + primary aggregators + core direct DEXs first in the logo stack.
  const ordered = [...specialty, ...aggregators, ...directAmms];

  let routingNote = "Eligible SPL Token venues from the live server registry.";
  if (isT22) {
    routingNote =
      "Token-2022 mint: restricted to Token-2022-compatible aggregators and CLMM/CPMM/DLMM pools.";
  } else if (token.category === "lst") {
    routingNote =
      "Liquid Staking Token (LST): includes Sanctum & Sanctum Infinity stake-pool routers alongside Solana DEXs and aggregators.";
  } else if (token.category === "stable") {
    routingNote =
      "Stablecoin: includes Saber StableSwap alongside Solana CLMMs, orderbooks, and aggregators.";
  } else if (token.category === "meme") {
    routingNote =
      "Solana meme token: includes PumpSwap/launchpad AMMs alongside Solana DEXs and aggregators.";
  } else if (isRwa) {
    routingNote =
      "Tokenized RWA/equity: routed through Solana aggregators and concentrated liquidity pools.";
  }

  return {
    confirmedDex: null,
    specialty,
    aggregators,
    directAmms,
    ordered,
    routingNote,
  };
}
