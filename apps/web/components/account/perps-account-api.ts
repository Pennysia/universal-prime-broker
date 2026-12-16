/**
 * Client-side wire types, exact bigint E18 unified equity math, and symbol mapping
 * for `GET /api/v1/perps/account?wallet=<WALLET>` on `/portfolio`.
 */
import { parseDecimal } from "@upb/core/decimal";
import { DASH, formatUsd, MINUS } from "@upb/core/format";
import type { UsdE18 } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";

export type PerpsAccountVenueId =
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
export type PerpsAccountSide = "long" | "short";

export interface PerpsAccountPositionWire {
  readonly venue: PerpsAccountVenueId;
  readonly symbol: string;
  readonly side: PerpsAccountSide;
  readonly sizeBase: string;
  readonly entryPriceUsd: string;
  readonly markPriceUsd: string | null;
  readonly collateralUsd: string | null;
  readonly unrealizedPnlUsd: string | null;
  readonly fundingUsd: string | null;
  readonly liquidationPriceUsd: string | null;
  readonly isolated: boolean;
}

export type PerpsVenueAccountStatusWire =
  | {
      readonly venue: PerpsAccountVenueId;
      readonly ok: true;
      readonly initialized: boolean;
      readonly collateralUsd: string;
      readonly unrealizedPnlUsd: string;
      readonly positionCount: number;
    }
  | {
      readonly venue: PerpsAccountVenueId;
      readonly ok: false;
      readonly reason: string;
    };

export interface PerpsAccountWire {
  readonly wallet: string;
  readonly totalCollateralUsd: string;
  readonly totalUnrealizedPnlUsd: string;
  readonly positions: readonly PerpsAccountPositionWire[];
  readonly venues: readonly PerpsVenueAccountStatusWire[];
  readonly observedAt: number;
}

const PERP_TO_TOKEN_ALIAS: Readonly<Record<string, string>> = {
  BTC: "cbBTC",
  KBONK: "BONK",
  BONK: "BONK",
  XAU: "GLDx",
  SP500: "SPYx",
  QQQ: "QQQx",
  NVDA: "NVDAx",
  TSLA: "TSLAx",
  GOOGL: "GOOGLx",
  META: "METAx",
  AAPL: "AAPLx",
  MSFT: "MSFTx",
  AMZN: "AMZNx",
  CRCL: "CRCLx",
  MSTR: "MSTRx",
  SKHYNIX: "SKHY",
};

const REVIEWED_BY_UPPER: ReadonlyMap<string, string> = new Map(
  REVIEWED_TOKENS.map((t) => [t.symbol.toUpperCase(), t.symbol]),
);

/** Maps a perp symbol (e.g. `BTC`, `kBONK`, `XAU`, `SOL`) to its reviewed token symbol if listed. */
export function perpSymbolToTokenSymbol(perpSymbol: string): string | null {
  const clean = perpSymbol
    .trim()
    .replace(/-PERP$/i, "")
    .toUpperCase();
  if (clean === "") return null;
  const direct = REVIEWED_BY_UPPER.get(clean);
  if (direct !== undefined) return direct;
  const aliased = PERP_TO_TOKEN_ALIAS[clean];
  if (aliased !== undefined) return REVIEWED_BY_UPPER.get(aliased.toUpperCase()) ?? aliased;
  return null;
}

/** Deep link to manage or trade a perp symbol on its unified `/t/<SYMBOL>?leverage=<N>` page. */
export function perpManageHref(perpSymbol: string, leverage = 5): string {
  const tokenSym = perpSymbolToTokenSymbol(perpSymbol);
  if (tokenSym === null) return "/perps";
  return `/t/${encodeURIComponent(tokenSym)}?leverage=${leverage}`;
}

/** Parses a signed decimal USD wire string into exact signed `UsdE18` bigint, or null if invalid. */
export function parseSignedUsdE18(text: string | null | undefined): bigint | null {
  if (text === null || text === undefined) return null;
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const negative = trimmed.startsWith("-");
  const unsigned = negative
    ? trimmed.slice(1)
    : trimmed.startsWith("+")
      ? trimmed.slice(1)
      : trimmed;
  const parsed = parseDecimal(unsigned, 18, "truncate");
  if (!parsed.ok) return null;
  return negative ? -parsed.value : parsed.value;
}

/** Formats a signed decimal USD string with explicit `+` / `−` prefix using exact bigint formatting. */
export function formatSignedUsdDecimal(text: string | null | undefined): string {
  const value = parseSignedUsdE18(text);
  if (value === null) return DASH;
  if (value === 0n) return "$0.00";
  const absFormatted = formatUsd((value < 0n ? -value : value) as UsdE18);
  return value > 0n ? `+${absFormatted}` : `${MINUS}${absFormatted}`;
}

/** Formats an unsigned or signed decimal USD string cleanly, or `—` when missing. */
export function formatUsdDecimal(text: string | null | undefined): string {
  const value = parseSignedUsdE18(text);
  if (value === null) return DASH;
  return formatUsd(value as UsdE18);
}

/** Sums spot USD (from display-edge summary) + perp collateral + perp unrealized PnL in exact E18. */
export function computeUnifiedEquityText(
  spotUsd: number | null,
  perps: PerpsAccountWire | null,
): string {
  const spotE18 =
    spotUsd !== null && Number.isFinite(spotUsd) ? parseSignedUsdE18(spotUsd.toFixed(6)) : null;
  const collateralE18 = perps !== null ? parseSignedUsdE18(perps.totalCollateralUsd) : null;
  const pnlE18 = perps !== null ? parseSignedUsdE18(perps.totalUnrealizedPnlUsd) : null;

  if (spotE18 === null && collateralE18 === null) return DASH;
  const total = (spotE18 ?? 0n) + (collateralE18 ?? 0n) + (pnlE18 ?? 0n);
  return formatUsd(total as UsdE18);
}

export const PERPS_ACCOUNT_VENUE_LABELS: Readonly<Record<PerpsAccountVenueId, string>> = {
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

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

export async function loadPerpsAccount(
  wallet: string,
  fetchFn: typeof fetch = defaultFetch,
  signal?: AbortSignal,
): Promise<
  | { readonly ok: true; readonly data: PerpsAccountWire }
  | { readonly ok: false; readonly message: string }
> {
  try {
    const url = `/api/v1/perps/account?wallet=${encodeURIComponent(wallet)}`;
    const res = await fetchFn(url, signal === undefined ? undefined : { signal });
    const body = (await res.json().catch(() => null)) as
      | PerpsAccountWire
      | { readonly error?: { readonly message?: string } }
      | null;
    if (!res.ok || body === null || !("positions" in body)) {
      const msg =
        (body as { readonly error?: { readonly message?: string } } | null)?.error?.message ??
        "Could not load perpetual positions right now.";
      return { ok: false, message: msg };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, message: "aborted" };
    }
    return { ok: false, message: "Could not reach perpetual venues right now." };
  }
}
