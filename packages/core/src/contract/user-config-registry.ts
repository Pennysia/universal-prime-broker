/**
 * Single source of truth for user-configurable web settings.
 * Referenced by the Admin Console (/admin/features) and verified against docs/FEATURES.md.
 */

export interface UserConfigSpec {
  readonly id: string;
  readonly name: string;
  readonly surface: string;
  readonly values: string;
  readonly defaultValue: string;
  readonly persistence: string;
  readonly adminCap: string | null;
}

export const USER_CONFIG_SPECS: readonly UserConfigSpec[] = Object.freeze([
  {
    id: "theme",
    name: "Appearance Theme",
    surface: "Header / Profile",
    values: "light | dark | system",
    defaultValue: "system",
    persistence: "localStorage",
    adminCap: null,
  },
  {
    id: "slippage_bps",
    name: "Spot Slippage Tolerance",
    surface: "Trade Box (/t/[symbol])",
    values: "0.01% – 10.00% (presets + custom)",
    defaultValue: "0.50% (50 bps)",
    persistence: "localStorage",
    adminCap: "maxSlippageBps",
  },
  {
    id: "execution_mode",
    name: "Execution Lane",
    surface: "Trade Box (/t/[symbol])",
    values: "standard (SWQOS) | mev_protect (Sender Max)",
    defaultValue: "standard",
    persistence: "Session state",
    adminCap: "SENDER_URL",
  },
  {
    id: "spot_order_mode",
    name: "Spot Order Mode",
    surface: "Trade Box (/t/[symbol])",
    values: "Swap | Limit | Smart Fill",
    defaultValue: "Swap",
    persistence: "Session state",
    adminCap: "ordersPaused",
  },
  {
    id: "spot_limit_params",
    name: "Spot Limit Target & Expiry",
    surface: "Trade Box → Limit",
    values: "Target USD (-5%..+5% or custom), Expiry 1d | 7d | 30d | Never",
    defaultValue: "Market price, 7d",
    persistence: "Per-order",
    adminCap: "ordersPaused",
  },
  {
    id: "smart_fill_slices",
    name: "Smart Fill Slice Count",
    surface: "Trade Box → Smart Fill",
    values: "2x | 3x | 4x | 5x micro-slices",
    defaultValue: "3x (auto-suggested ≥ 1.5% impact)",
    persistence: "Per-order",
    adminCap: "maxOrderUsd",
  },
  {
    id: "perps_leverage",
    name: "Perps Leverage Multiplier",
    surface: "Trade Box (perp-enabled tokens)",
    values: "1x (Spot) up to venue max leverage",
    defaultValue: "1x (Spot)",
    persistence: "Session / ?leverage=N",
    adminCap: "perpsMaxLeverage",
  },
  {
    id: "perps_order_controls",
    name: "Perps Order Type, TIF & TP/SL",
    surface: "Trade Box (Perp mode)",
    values: "Market | Limit, TIF GTC | IOC | ALO, optional TP/SL USD",
    defaultValue: "Market, GTC, no TP/SL",
    persistence: "Per-order",
    adminCap: "perpsEnabled",
  },
  {
    id: "preferred_counter_token",
    name: "Preferred Quote / Counter Token",
    surface: "Trade Box token picker",
    values: "USDC, SOL, USDT, or any catalog token",
    defaultValue: "USDC (SOL when viewing USDC)",
    persistence: "localStorage",
    adminCap: null,
  },
  {
    id: "chart_engine",
    name: "Price Chart Engine",
    surface: "Token Chart toolbar",
    values: "Pennysia SVG | TradingView | GeckoTerminal",
    defaultValue: "Pennysia SVG",
    persistence: "localStorage",
    adminCap: null,
  },
  {
    id: "chart_range_overlays",
    name: "Chart Timeframe & Overlays",
    surface: "Token Chart (/t/[symbol])",
    values: "1H | 1D | 1W | 1M | 1Y | All; Price, Volume, MCap, Holders, Liquidity, Smart Money",
    defaultValue: "1D; Price + Volume ON",
    persistence: "localStorage (overlays)",
    adminCap: null,
  },
  {
    id: "orderbook_venue_filter",
    name: "Orderbook Venue Filter",
    surface: "Token & Perps L2 Orderbook",
    values: "All or any subset of 9 live L2 venues",
    defaultValue: "All live venues",
    persistence: "Session state",
    adminCap: "perpsAllowedVenues",
  },
  {
    id: "verified_tokens_filter",
    name: "Verified Tokens Only Toggle",
    surface: "Explore & Token Search",
    values: "Verified only | All Solana universe",
    defaultValue: "Admin default (verifiedTokensOnlyDefault)",
    persistence: "Session state",
    adminCap: "verifiedTokensOnlyDefault",
  },
  {
    id: "watchlist_bookmarks",
    name: "Token Watchlist & Bookmarks",
    surface: "Navbar, Token Header, Profile",
    values: "Any Solana token mints",
    defaultValue: "Empty (starter suggestions)",
    persistence: "localStorage",
    adminCap: null,
  },
  {
    id: "price_alerts",
    name: "Target Price Alerts",
    surface: "Token Utility Bar & Profile",
    values: "Above/below USD price threshold per token",
    defaultValue: "None",
    persistence: "Server alert subscription",
    adminCap: "VAPID_PUBLIC_KEY",
  },
]);
