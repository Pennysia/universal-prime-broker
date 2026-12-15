/**
 * The pieces of GET /api/v1/meta, as pure functions: the CoinGecko plan as the web shows it,
 * which providers are on, what the server can do, and the report's modelling assumptions.
 * Nothing here calls an upstream; the plan and the rent come in already observed.
 */
import type { PlanState } from "@upb/coingecko/types";
import type { Assumptions, Capabilities, PlanView, ProviderView } from "@upb/core/contract/meta";
import { INDEX_LAG_MS } from "@upb/core/model/observed";
import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import { BAND_FLOOR_CENTI_BPS } from "@upb/core/report-math";
import type { ProviderRegistry } from "@upb/sources/types";

/** The plan without its free-text detail (which may quote CoinGecko). */
export function planView(state: PlanState): PlanView {
  if (state.state !== "resolved") {
    return { plan: null, state: state.state, precision: null, label: null, resolvedAt: null };
  }
  const { profile, resolvedAt } = state;
  return {
    plan: profile.id,
    state: "resolved",
    precision: profile.secondCandles ? "second" : "minute",
    label: profile.badge,
    resolvedAt,
  };
}

/**
 * Providers that are off are off because they need a key nobody configured: only Jupiter,
 * Raptor and Raydium have a keyless tier (design 2.5). An enabled provider says for itself.
 */
const KEYED_WHEN_OFF: Readonly<Record<ProviderId, boolean>> = {
  jupiter: false,
  raptor: false,
  raydium: false,
  zerox: true,
  titan: true,
  okx: true,
  dflow: true,
  bitget: true,
  binance: true,
  hashflow: true,
  liquidmesh: true,
  jupiterz: true,
  oneinch: true,
  delora: true,
  sunrise: true,
  lifi: false,
  relay: false,
  debridge: false,
  rubic: false,
  rango: true,
  rocketx: true,
  raydium_cpmm: false,
  raydium_amm: false,
  raydium_clmm: false,
  orca: false,
  meteora_dlmm: false,
  meteora_damm_v2: false,
  meteora_damm_v1: false,
  meteora_dbc: false,
  pumpswap: false,
  pumpfun: false,
  launchlab: false,
  pancakeswap: false,
  byreal: false,
  saber: false,
  sanctum: false,
  sanctum_infinity: false,
  manifest: false,
  archer: false,
  deriverse: false,
  dooar: false,
  metadao: false,
  omnipair: false,
};

/** Every known provider in PROVIDER_ORDER, on or off (honoring operator pausedSources). */
export function providerViews(
  registry: Pick<ProviderRegistry, "get">,
  pausedSources?: ReadonlySet<string>,
): ProviderView[] {
  return PROVIDER_ORDER.map((id) => {
    const provider = registry.get(id);
    if (provider === null) return { id, enabled: false, needsKey: KEYED_WHEN_OFF[id] };
    const paused = pausedSources?.has(id) ?? false;
    return { id, enabled: !paused, needsKey: provider.needsKey };
  });
}

export interface CapabilityInputs {
  /** The orders service answers (its module and store are wired). */
  ordersWired: boolean;
  senderOn: boolean;
  plan: PlanState;
}

export function capabilities(inputs: CapabilityInputs): Capabilities {
  return {
    orders: inputs.ordersWired,
    sender: inputs.senderOn,
    secondCandles: inputs.plan.state === "resolved" && inputs.plan.profile.secondCandles,
  };
}

/** The report's modelling choices, from the one place each is defined. */
export const ASSUMPTIONS: Assumptions = Object.freeze({
  bandFloorCentiBps: Object.freeze({
    candles: BAND_FLOOR_CENTI_BPS.candles,
    priorTrade: BAND_FLOOR_CENTI_BPS.prior_trade,
  }),
  indexLagMs: INDEX_LAG_MS,
});
