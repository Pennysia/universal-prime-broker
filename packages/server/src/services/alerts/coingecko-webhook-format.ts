/**
 * Transient CoinGecko Webhooks Beta event parser, subscriber matcher, and concise Web Push
 * payload formatter. Pure in-memory; never persists webhook payloads to disk (Rule 13).
 */
import type { TokenInfo, UnixMs } from "@upb/core/model/amount";
import type { PushTarget } from "./push";
import type { PriceAlert } from "./store";

export const SUPPORTED_WEBHOOK_EVENTS = [
  "cg.coin.price.moved",
  "cg.coin.listed",
  "cg.coin.exchange.added",
  "cg.insight.published",
  "cg.news.published",
] as const;

export type CoinGeckoWebhookEventType = (typeof SUPPORTED_WEBHOOK_EVENTS)[number];

const SUPPORTED_SET: ReadonlySet<string> = new Set(SUPPORTED_WEBHOOK_EVENTS);
const MAX_TITLE_CHARS = 80;
const MAX_BODY_CHARS = 180;

export interface ParsedWebhookEnvelope {
  readonly event: string;
  readonly supported: boolean;
  readonly deliveryId: string | null;
  readonly data: Record<string, unknown>;
}

export interface WebhookPushPayload {
  readonly type: "coingecko_webhook";
  readonly event: CoinGeckoWebhookEventType;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly url: string;
  readonly timestamp: UnixMs;
}

export interface TokenLookup {
  readonly byCoinId: ReadonlyMap<string, TokenInfo>;
  readonly bySymbol: ReadonlyMap<string, TokenInfo>;
  readonly byMint: ReadonlyMap<string, TokenInfo>;
}

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;

const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

export function buildTokenLookup(tokens: readonly TokenInfo[]): TokenLookup {
  const byCoinId = new Map<string, TokenInfo>();
  const bySymbol = new Map<string, TokenInfo>();
  const byMint = new Map<string, TokenInfo>();
  for (const token of tokens) {
    byMint.set(token.mint, token);
    bySymbol.set(token.symbol.toUpperCase(), token);
    if (token.coingeckoId !== null) {
      byCoinId.set(token.coingeckoId.toLowerCase(), token);
    }
  }
  return { byCoinId, bySymbol, byMint };
}

export function isSupportedWebhookEvent(value: string): value is CoinGeckoWebhookEventType {
  return SUPPORTED_SET.has(value);
}

/** Extracts event type, optional delivery ID, and data record from a parsed JSON body. */
export function parseWebhookEnvelope(
  body: unknown,
  headerDeliveryId: string | null,
): ParsedWebhookEnvelope | null {
  const root = rec(body);
  if (root === null) return null;
  const event = str(root["event"]) ?? str(root["event_type"]) ?? str(root["type"]);
  if (event === null) return null;

  const rawDelivery =
    str(headerDeliveryId) ??
    str(root["delivery_id"]) ??
    str(root["deliveryId"]) ??
    str(root["event_id"]) ??
    str(root["eventId"]) ??
    str(root["id"]);
  const deliveryId = rawDelivery !== null ? rawDelivery.slice(0, 128) : null;
  const data = rec(root["data"]) ?? root;

  return {
    event,
    supported: isSupportedWebhookEvent(event),
    deliveryId,
    data,
  };
}

interface EventCoinRef {
  readonly mints: ReadonlySet<string>;
  readonly symbols: ReadonlySet<string>;
  readonly primarySymbol: string | null;
}

function addCoinRef(
  rawId: string | null,
  rawSym: string | null,
  rawMint: string | null,
  lookup: TokenLookup,
  mints: Set<string>,
  symbols: Set<string>,
): string | null {
  if (rawMint !== null) {
    mints.add(rawMint);
    const hit = lookup.byMint.get(rawMint);
    if (hit !== undefined) symbols.add(hit.symbol.toUpperCase());
  }
  if (rawId !== null) {
    const hit = lookup.byCoinId.get(rawId.toLowerCase());
    if (hit !== undefined) {
      mints.add(hit.mint);
      symbols.add(hit.symbol.toUpperCase());
      return hit.symbol;
    }
  }
  if (rawSym !== null) {
    const upper = rawSym.toUpperCase();
    symbols.add(upper);
    const hit = lookup.bySymbol.get(upper);
    if (hit !== undefined) {
      mints.add(hit.mint);
      return hit.symbol;
    }
    return upper;
  }
  return null;
}

function extractCoinRefs(data: Record<string, unknown>, lookup: TokenLookup): EventCoinRef {
  const mints = new Set<string>();
  const symbols = new Set<string>();
  const primary = addCoinRef(
    str(data["coin_id"]) ?? str(data["coinId"]) ?? str(data["id"]),
    str(data["symbol"]) ?? str(data["coin_symbol"]),
    str(data["mint"]) ?? str(data["contract_address"]) ?? str(data["address"]),
    lookup,
    mints,
    symbols,
  );

  const list = data["coins"] ?? data["mentioned_coins"] ?? data["tickers"];
  if (Array.isArray(list)) {
    for (const item of list.slice(0, 20)) {
      if (typeof item === "string") {
        addCoinRef(item, item, null, lookup, mints, symbols);
      } else {
        const obj = rec(item);
        if (obj !== null) {
          addCoinRef(
            str(obj["coin_id"]) ?? str(obj["id"]),
            str(obj["symbol"]),
            str(obj["mint"]) ?? str(obj["contract_address"]),
            lookup,
            mints,
            symbols,
          );
        }
      }
    }
  }
  return { mints, symbols, primarySymbol: primary };
}

/** Matches unique active push targets (deduplicated by `endpointHash`). */
export function matchWebhookTargets(
  event: CoinGeckoWebhookEventType,
  data: Record<string, unknown>,
  activeAlerts: readonly PriceAlert[],
  lookup: TokenLookup,
): { targets: readonly PushTarget[]; primarySymbol: string | null } {
  const refs = extractCoinRefs(data, lookup);
  const targeted = event === "cg.coin.price.moved" || event === "cg.coin.exchange.added";
  const filterByCoin =
    targeted ||
    ((event === "cg.insight.published" || event === "cg.news.published") &&
      (refs.mints.size > 0 || refs.symbols.size > 0));

  const seen = new Set<string>();
  const targets: PushTarget[] = [];
  for (const alert of activeAlerts) {
    if (seen.has(alert.endpointHash)) continue;
    if (filterByCoin) {
      const hit = refs.mints.has(alert.mint) || refs.symbols.has(alert.symbol.toUpperCase());
      if (!hit) continue;
    }
    seen.add(alert.endpointHash);
    targets.push({ endpoint: alert.endpoint, p256dh: alert.p256dh, auth: alert.auth });
  }
  return { targets, primarySymbol: refs.primarySymbol };
}

function formatPriceText(price: number | null): string | null {
  if (price === null || price <= 0) return null;
  if (price >= 1) return `$${price.toFixed(2)}`;
  return `$${price.toPrecision(4)}`;
}

/** Builds a concise RFC 8291 Web Push JSON payload for a supported CoinGecko webhook event. */
export function formatWebhookPush(
  event: CoinGeckoWebhookEventType,
  data: Record<string, unknown>,
  primarySymbol: string | null,
  deliveryId: string | null,
  now: UnixMs,
): WebhookPushPayload {
  const sym = primarySymbol ?? str(data["symbol"])?.toUpperCase() ?? str(data["name"]) ?? "Token";
  const tag = deliveryId !== null ? `cg:${event}:${deliveryId}` : `cg:${event}:${now}`;
  const tokenUrl = primarySymbol !== null ? `/t/${encodeURIComponent(primarySymbol)}` : "/markets";

  if (event === "cg.coin.price.moved") {
    const pct = num(data["change_pct"]) ?? num(data["price_change_percentage"]) ?? num(data["pct"]);
    const priceText = formatPriceText(num(data["price_usd"]) ?? num(data["price"]));
    const moveText = pct !== null ? `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%` : "moved";
    const body =
      priceText !== null ? `${sym} moved ${moveText} to ${priceText}` : `${sym} price ${moveText}`;
    return {
      type: "coingecko_webhook",
      event,
      title: clip(`${sym} price move`, MAX_TITLE_CHARS),
      body: clip(body, MAX_BODY_CHARS),
      tag,
      url: tokenUrl,
      timestamp: now,
    };
  }
  if (event === "cg.coin.listed") {
    const name = str(data["name"]) ?? sym;
    return {
      type: "coingecko_webhook",
      event,
      title: clip(`New listing: ${sym}`, MAX_TITLE_CHARS),
      body: clip(`${name} (${sym}) was newly listed.`, MAX_BODY_CHARS),
      tag,
      url: "/markets",
      timestamp: now,
    };
  }
  if (event === "cg.coin.exchange.added") {
    const exchange = str(data["exchange"]) ?? str(data["exchange_name"]) ?? "a new exchange";
    return {
      type: "coingecko_webhook",
      event,
      title: clip(`${sym} exchange listing`, MAX_TITLE_CHARS),
      body: clip(`${sym} added on ${exchange}.`, MAX_BODY_CHARS),
      tag,
      url: tokenUrl,
      timestamp: now,
    };
  }
  const headline =
    str(data["title"]) ?? str(data["headline"]) ?? str(data["summary"]) ?? "New market update";
  const label = event === "cg.insight.published" ? "Market insight" : "Market news";
  return {
    type: "coingecko_webhook",
    event,
    title: clip(primarySymbol !== null ? `${primarySymbol} · ${label}` : label, MAX_TITLE_CHARS),
    body: clip(headline, MAX_BODY_CHARS),
    tag,
    url: primarySymbol !== null ? tokenUrl : "/markets",
    timestamp: now,
  };
}
