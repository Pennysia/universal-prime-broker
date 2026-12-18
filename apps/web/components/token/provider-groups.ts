/**
 * Provider filter categories for `Available offers` + shared Perps client DTOs,
 * symbol normalization, and module-level cached `/api/v1/perps/markets` lookup.
 * Pure digit parsing only (no floating-point string coercion).
 */

import type { UnixMs } from "@upb/core/model/amount";
import type { ProviderId } from "@upb/core/model/offer";

export type OfferFilterGroup = "all" | "dexs" | "intent" | "mm" | "protocol";

export const OFFER_FILTER_TABS: readonly {
  readonly id: OfferFilterGroup;
  readonly label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "dexs", label: "DEXs" },
  { id: "intent", label: "Intent network" },
  { id: "mm", label: "Market maker" },
  { id: "protocol", label: "Protocol" },
];

const DEX_PROVIDERS: readonly ProviderId[] = [
  "jupiter",
  "raptor",
  "zerox",
  "titan",
  "okx",
  "bitget",
  "binance",
  "liquidmesh",
  "delora",
  "sunrise",
  "lifi",
  "rubic",
  "rango",
  "rocketx",
];
const INTENT_PROVIDERS: readonly ProviderId[] = ["oneinch", "dflow", "relay", "debridge"];
const MM_PROVIDERS: readonly ProviderId[] = ["hashflow", "jupiterz"];

const DEX_SET: ReadonlySet<ProviderId> = new Set(DEX_PROVIDERS);
const INTENT_SET: ReadonlySet<ProviderId> = new Set(INTENT_PROVIDERS);
const MM_SET: ReadonlySet<ProviderId> = new Set(MM_PROVIDERS);

export function offerGroupOf(provider: ProviderId): Exclude<OfferFilterGroup, "all"> {
  if (DEX_SET.has(provider)) return "dexs";
  if (INTENT_SET.has(provider)) return "intent";
  if (MM_SET.has(provider)) return "mm";
  return "protocol";
}

export type PerpsVenueId =
  | "pacifica"
  | "phoenix"
  | "jupiter_perps"
  | "gmtrade"
  | "bulk"
  | "bullet"
  | "imperial"
  | "velocity"
  | "hyperliquid"
  | "orderly"
  | "lighter"
  | "aster"
  | "backpack";
export type L2PerpsVenueId =
  | "pacifica"
  | "phoenix"
  | "bulk"
  | "bullet"
  | "imperial"
  | "velocity"
  | "hyperliquid"
  | "aster"
  | "backpack";
export type PerpsSide = "long" | "short";
export type PerpsExecutableAction = "open" | "close" | "deposit" | "withdraw";

const DEFAULT_VENUE_ACTIONS: Readonly<Record<PerpsVenueId, readonly PerpsExecutableAction[]>> = {
  pacifica: ["open", "close", "deposit", "withdraw"],
  jupiter_perps: ["open", "close"],
  phoenix: ["withdraw"],
  gmtrade: ["open", "close"],
  bulk: ["open", "close", "deposit", "withdraw"],
  bullet: [],
  imperial: [],
  velocity: [],
  hyperliquid: [],
  orderly: [],
  lighter: [],
  aster: [],
  backpack: [],
};

export function canExecutePerpsAction(
  venue: PerpsVenueId,
  action: PerpsExecutableAction,
  preview?: Pick<PerpsPreviewItem, "executableActions"> | null,
): boolean {
  const list = preview?.executableActions ?? DEFAULT_VENUE_ACTIONS[venue];
  return list.includes(action);
}

export interface PerpsMarketItem {
  readonly symbol: string;
  readonly venue: PerpsVenueId;
  readonly markPriceUsd: string;
  readonly indexPriceUsd: string;
  readonly fundingRateHourlyBps: number | null;
  readonly openInterestUsd: string | null;
  readonly maxLeverage: number;
  readonly minLeverage?: number;
  readonly leverageStep?: number;
  readonly minNotionalUsd: string;
  readonly takerFeeBps: number | null;
  readonly maintenanceMarginBps: number;
  readonly observedAt: UnixMs;
}

export interface PerpsMarketsPayload {
  readonly marketsBySymbol: Readonly<Record<string, readonly PerpsMarketItem[]>>;
  readonly observedAt: UnixMs;
}

export interface PerpsPreviewItem {
  readonly venue: PerpsVenueId;
  readonly symbol: string;
  readonly side: PerpsSide;
  readonly sizeUsd: string;
  readonly collateralUsd: string;
  readonly leverage: number;
  readonly entryPriceUsd: string;
  readonly estLiquidationPriceUsd: string;
  readonly estimatedFeeUsd: string;
  readonly priceImpactBps: number;
  readonly fundingHourlyBps: number | null;
  readonly carry24hUsd: string | null;
  readonly allInCostBps: number;
  readonly savingsBpsVsNext: number | null;
  readonly observedAt: UnixMs;
  readonly executableActions?: readonly PerpsExecutableAction[];
}

export interface PerpsGuardrailsView {
  readonly perpsEnabled: boolean;
  readonly allowedVenues: readonly PerpsVenueId[];
  readonly maxLeverage: number | null;
  readonly minLeverage: number;
  readonly maxNotionalUsd: number;
  readonly maxMarketAgeMs: number;
}

export interface PerpsPreviewResponse {
  readonly previews: readonly PerpsPreviewItem[];
  readonly refusals: readonly {
    readonly venue: PerpsVenueId;
    readonly code: string;
    readonly reason: string;
  }[];
  readonly guardrails: PerpsGuardrailsView;
  readonly observedAt: UnixMs;
}

export interface PerpsPositionItem {
  readonly venue: PerpsVenueId;
  readonly symbol: string;
  readonly side: PerpsSide;
  readonly sizeBase: string;
  readonly entryPriceUsd: string;
  readonly markPriceUsd: string | null;
  readonly collateralUsd: string | null;
  readonly unrealizedPnlUsd: string | null;
  readonly fundingUsd: string | null;
  readonly liquidationPriceUsd: string | null;
  readonly isolated: boolean;
}

export interface PerpsAccountPayload {
  readonly wallet: string;
  readonly totalCollateralUsd: string;
  readonly totalUnrealizedPnlUsd: string;
  readonly positions: readonly PerpsPositionItem[];
  readonly venues?: readonly {
    readonly venue: PerpsVenueId;
    readonly ok: boolean;
    readonly collateralUsd?: string;
  }[];
  readonly observedAt: UnixMs;
}

const PERP_SYMBOL_MAP: Readonly<Record<string, string>> = {
  BONK: "KBONK",
  KBONK: "KBONK",
  CBBTC: "BTC",
  WBTC: "BTC",
  WETH: "ETH",
  WSOL: "SOL",
  NVDAX: "NVDA",
  TSLAX: "TSLA",
  GOOGLX: "GOOGL",
  METAX: "META",
  CRCLX: "CRCL",
  MSTRX: "MSTR",
  QQQX: "QQQ",
  SPYX: "SP500",
  GLDX: "XAU",
  SKHY: "SKHYNIX",
};

/** Maps a Solana token symbol to its canonical uppercase perpetual symbol. */
export function perpSymbolFor(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  return PERP_SYMBOL_MAP[upper] ?? upper;
}

const VENUE_DISPLAY_NAMES: Readonly<Record<PerpsVenueId, string>> = {
  pacifica: "Pacifica",
  phoenix: "Phoenix Perps",
  jupiter_perps: "Jupiter Perps",
  gmtrade: "GMTrade",
  bulk: "Bulk",
  bullet: "Bullet",
  imperial: "Imperial",
  velocity: "Velocity",
  hyperliquid: "Hyperliquid",
  orderly: "Orderly",
  lighter: "Lighter",
  aster: "Aster",
  backpack: "Backpack",
};

export function venueDisplayName(venue: PerpsVenueId): string {
  return VENUE_DISPLAY_NAMES[venue];
}

export function parsePositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  let value = 0;
  for (let i = 0; i < trimmed.length; i += 1) value = value * 10 + (trimmed.charCodeAt(i) - 48);
  return value > 0 ? value : null;
}

export function parsePositiveDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,4}(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  let whole = 0;
  for (let i = 0; i < wholePart.length; i += 1) whole = whole * 10 + (wholePart.charCodeAt(i) - 48);
  let frac = 0;
  for (let i = 0; i < fracPart.length; i += 1) frac = frac * 10 + (fracPart.charCodeAt(i) - 48);
  const scale = fracPart.length === 0 ? 1 : 10 ** fracPart.length;
  const value = whole + frac / scale;
  return value > 0 ? Math.round(value * 100) / 100 : null;
}

export function formatLeverage(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function formatDecimalUsd(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "—";
  const trimmed = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return "—";
  const negative = trimmed.startsWith("-");
  const body = negative ? trimmed.slice(1) : trimmed;
  const [wholePart = "0", fracPart = ""] = body.split(".");
  const grouped = wholePart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimals = wholePart === "0" ? 4 : 2;
  const frac = fracPart.slice(0, decimals).padEnd(2, "0");
  return `${negative ? "-$" : "$"}${grouped}.${frac}`;
}

const MARKETS_TTL_MS = 30_000;
let cachedMarkets: { readonly data: PerpsMarketsPayload; readonly at: number } | null = null;
let inflightMarkets: Promise<PerpsMarketsPayload | null> | null = null;

export function fetchPerpsMarketsCached(): Promise<PerpsMarketsPayload | null> {
  const now = Date.now();
  if (cachedMarkets !== null && now - cachedMarkets.at < MARKETS_TTL_MS) {
    return Promise.resolve(cachedMarkets.data);
  }
  if (inflightMarkets !== null) return inflightMarkets;
  inflightMarkets = fetch("/api/v1/perps/markets", { headers: { accept: "application/json" } })
    .then(async (res) => {
      if (!res.ok) return null;
      const payload = (await res.json()) as PerpsMarketsPayload;
      cachedMarkets = { data: payload, at: Date.now() };
      return payload;
    })
    .catch(() => null)
    .finally(() => {
      inflightMarkets = null;
    });
  return inflightMarkets;
}
