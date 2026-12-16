/**
 * Token orderbook loader (`GET /api/v1/tokens/:mint/orderbook`).
 * Maps Solana token mints/symbols to live L2 perpetual orderbooks (Pacifica / Phoenix Perps)
 * via an injected L2 loader; for spot-only tokens with no live L2 market, derives real live
 * ask-side depth levels from on-chain spot quote depth (`mode: "depth"`) or fails closed with
 * `bids: [], asks: [], reason: "no_orderbook"`. Zero synthesized orders.
 */
import { toDecimalString } from "@upb/core/decimal";
import type { Mint, TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { DepthLoader } from "./depth";
import type { OrderbookLevel, OrderbookResponse } from "./types";

/** Explicit symbol -> perp book symbol mapping for Solana tokens. */
const TOKEN_TO_PERP_SYMBOL: Readonly<Record<string, string>> = {
  SOL: "SOL",
  WSOL: "SOL",
  CBBTC: "BTC",
  WBTC: "BTC",
  BTC: "BTC",
  ETH: "ETH",
  WETH: "ETH",
  BONK: "kBONK",
  KBONK: "kBONK",
  PUMP: "PUMP",
  HYPE: "HYPE",
  FARTCOIN: "FARTCOIN",
  PENGU: "PENGU",
  JUP: "JUP",
  WIF: "WIF",
  RAY: "RAY",
  JTO: "JTO",
  PYTH: "PYTH",
  TRUMP: "TRUMP",
  ZEC: "ZEC",
  ORCA: "ORCA",
  ORE: "ORE",
  MET: "MET",
  RENDER: "RENDER",
  AERO: "AERO",
  LINK: "LINK",
  AAVE: "AAVE",
  UNI: "UNI",
  ENA: "ENA",
  CRV: "CRV",
  DOGE: "DOGE",
  SUI: "SUI",
  XRP: "XRP",
  BNB: "BNB",
  AVAX: "AVAX",
  ADA: "ADA",
  NEAR: "NEAR",
  TAO: "TAO",
  VIRTUAL: "VIRTUAL",
  ARB: "ARB",
  LTC: "LTC",
  WLD: "WLD",
  WLFI: "WLFI",
  LIT: "LIT",
  BP: "BP",
  SKR: "SKR",
  USELESS: "USELESS",
  PAXG: "PAXG",
  PEPE: "kPEPE",
  SHIB: "kSHIB",
  NVDAX: "NVDA",
  NVDA: "NVDA",
  TSLAX: "TSLA",
  TSLA: "TSLA",
  AMZN: "AMZN",
  AMD: "AMD",
  SPCX: "SPCX",
  SKHY: "SKHYNIX",
  GOOGLX: "GOOGL",
  METAX: "META",
  HOODX: "HOOD",
  CRCLX: "CRCL",
  MSTRX: "MSTR",
  QQQX: "QQQ",
  SPYX: "SP500",
  GLDX: "XAU",
  SLVX: "XAG",
};

/** Maps a reviewed token's symbol to its L2 perp market symbol, or null if spot-only. */
export function resolvePerpSymbol(tokenSymbol: string | null): string | null {
  if (tokenSymbol === null) return null;
  return TOKEN_TO_PERP_SYMBOL[tokenSymbol.trim().toUpperCase()] ?? null;
}

export type ExternalL2Loader = (
  symbol: string,
  signal?: AbortSignal,
  venue?: string,
) => Promise<OrderbookResponse>;

const L2_BOOK_VENUES = new Set([
  "pacifica",
  "phoenix",
  "bulk",
  "bullet",
  "imperial",
  "velocity",
  "hyperliquid",
  "aster",
  "backpack",
]);

/** Parses optional `?venue=` query param for `/api/v1/tokens/:mint/orderbook*`. */
export const TokenBookVenueQuerySchema: import("../../http/types").Schema<{ venue?: string }> = {
  parse(input) {
    if (typeof input !== "object" || input === null) return { ok: true, value: {} };
    const raw = (input as Record<string, unknown>)["venue"];
    if (raw === undefined || raw === "") return { ok: true, value: {} };
    if (typeof raw !== "string" || !L2_BOOK_VENUES.has(raw)) {
      return { ok: false, issues: ["venue must be a supported L2 venue"] };
    }
    return { ok: true, value: { venue: raw } };
  },
};

export interface TokenOrderbookDeps {
  readonly tokens?: readonly TokenInfo[];
  readonly loadL2Book?: ExternalL2Loader;
  readonly depth?: DepthLoader;
}

export interface TokenOrderbookLoader {
  load(mint: Mint, signal?: AbortSignal, venue?: string): Promise<OrderbookResponse>;
}

function roundClean(value: number): number {
  return Number(value.toPrecision(12));
}

function emptyOrderbook(mint: Mint, symbol: string | null, reason: string): OrderbookResponse {
  return {
    mint,
    symbol,
    mode: "depth",
    venue: null,
    bids: [],
    asks: [],
    midPrice: null,
    spreadBps: null,
    observedAt: null,
    source: null,
    reason,
  };
}

export function createTokenOrderbookLoader(deps: TokenOrderbookDeps): TokenOrderbookLoader {
  const byMint = new Map<string, TokenInfo>();
  for (const token of deps.tokens ?? REVIEWED_TOKENS) {
    byMint.set(token.mint, token);
  }

  return {
    async load(mint, signal, venue) {
      const token = byMint.get(mint) ?? null;
      const perpSymbol = resolvePerpSymbol(token?.symbol ?? null);

      if (perpSymbol !== null && deps.loadL2Book !== undefined) {
        const l2 = await deps.loadL2Book(perpSymbol, signal, venue);
        if (l2.source !== null && (l2.bids.length > 0 || l2.asks.length > 0)) {
          return { ...l2, mint };
        }
        if (venue !== undefined) {
          return emptyOrderbook(mint, perpSymbol, "no_orderbook");
        }
      }

      if (deps.depth === undefined || token === null) {
        return emptyOrderbook(mint, perpSymbol ?? token?.symbol ?? null, "no_orderbook");
      }

      const depthRes = await deps.depth.load(mint, signal);
      const asks: OrderbookLevel[] = [];
      let prevTotalTokens = 0;
      let primaryVenue: string | null = null;

      for (const tier of depthRes.tiers) {
        if (!tier.available || tier.outRaw === null) continue;
        const outBig = BigInt(tier.outRaw);
        if (outBig <= 0n) continue;
        const totalTokens = Number(toDecimalString(outBig, token.decimals));
        if (!Number.isFinite(totalTokens) || totalTokens <= 0) continue;
        const marginalTokens =
          totalTokens > prevTotalTokens ? totalTokens - prevTotalTokens : totalTokens;
        const price = roundClean(tier.sizeUsd / totalTokens);
        const size = roundClean(marginalTokens);
        const total = roundClean(totalTokens);
        if (price <= 0 || size <= 0) continue;
        asks.push({ price, size, total });
        prevTotalTokens = totalTokens;
        if (primaryVenue === null && tier.provider !== null) primaryVenue = tier.provider;
      }

      if (asks.length === 0) {
        return emptyOrderbook(mint, perpSymbol ?? token.symbol, "no_orderbook");
      }

      asks.sort((a, b) => a.price - b.price);
      return {
        mint,
        symbol: perpSymbol ?? token.symbol,
        mode: "depth",
        venue: primaryVenue,
        bids: [],
        asks,
        midPrice: null,
        spreadBps: null,
        observedAt: depthRes.observedAt,
        source: "providers",
        reason: null,
      };
    },
  };
}
