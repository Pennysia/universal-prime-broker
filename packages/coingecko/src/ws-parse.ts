/** CoinGecko WebSocket ActionCable frame builders and parsers for `C1`, `G1`, `G2`, `G4`. */
import { type UnixMs, unixMs } from "@upb/core/model/amount";

export type CgWsChannel = "C1" | "G1" | "G2" | "G4";

export const WS_CHANNEL_NAMES: Readonly<Record<CgWsChannel, string>> = Object.freeze({
  C1: "CGSimplePrice",
  G1: "OnchainSimpleTokenPrice",
  G2: "OnchainTrade",
  G4: "OnchainNewToken",
});

const NAME_TO_CHANNEL: ReadonlyMap<string, CgWsChannel> = new Map(
  (Object.entries(WS_CHANNEL_NAMES) as [CgWsChannel, string][]).map(([k, v]) => [v, k]),
);

export type CgWsNewTokenEventType = "launchpad_new" | "launchpad_graduated" | "dex_new";
const DEFAULT_G4_EVENTS: readonly CgWsNewTokenEventType[] = [
  "launchpad_new",
  "launchpad_graduated",
  "dex_new",
];

export interface CgWsSimplePriceEvent {
  readonly channel: "C1";
  readonly coinId: string;
  readonly vsCurrency: string;
  readonly price: number;
  readonly change24hPct: number | null;
  readonly marketCap: number | null;
  readonly volume24h: number | null;
  readonly fdv: number | null;
  readonly circulatingSupply: number | null;
  readonly ts: UnixMs;
}

export interface CgWsTokenPriceEvent {
  readonly channel: "G1";
  readonly network: string;
  readonly tokenAddress: string;
  readonly priceUsd: number;
  readonly change24hPct: number | null;
  readonly marketCapUsd: number | null;
  readonly volume24hUsd: number | null;
  readonly poolReserveUsd: number | null;
  readonly totalReserveUsd: number | null;
  readonly poolAddress: string | null;
  readonly ts: UnixMs;
}

export interface CgWsTradeEvent {
  readonly channel: "G2";
  readonly network: string;
  readonly poolAddress: string;
  readonly txHash: string;
  readonly sender: string | null;
  readonly blockNumber: bigint | null;
  readonly side: "buy" | "sell";
  readonly baseAmount: number | null;
  readonly quoteAmount: number | null;
  readonly volumeUsd: number | null;
  readonly priceQuote: number | null;
  readonly priceUsd: number | null;
  readonly ts: UnixMs;
}

export interface CgWsNewTokenEvent {
  readonly channel: "G4";
  readonly eventType: CgWsNewTokenEventType;
  readonly network: string;
  readonly tokenAddress: string;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly poolAddress: string | null;
  readonly launchpadPoolAddress: string | null;
  readonly ts: UnixMs;
}

export type CgWsEvent =
  | CgWsSimplePriceEvent
  | CgWsTokenPriceEvent
  | CgWsTradeEvent
  | CgWsNewTokenEvent;

export type WsFrame =
  | { readonly kind: "ping" }
  | { readonly kind: "pong" }
  | { readonly kind: "welcome" }
  | { readonly kind: "confirm"; readonly channel: CgWsChannel | null }
  | { readonly kind: "event"; readonly event: CgWsEvent }
  | { readonly kind: "ignored" };

const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
const num = (v: unknown): number | null => {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : null;
};
const nonNeg = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? n : null;
};
const pos = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};
const slotOf = (v: unknown): bigint | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0
    ? BigInt(v)
    : typeof v === "string" && /^[1-9]\d{0,19}$/.test(v)
      ? BigInt(v)
      : null;
const tsMs = (v: unknown): UnixMs | null => {
  const n = num(v);
  if (n === null || n <= 0) return null;
  const ms = n > 1e12 ? Math.floor(n) : Math.floor(n * 1000);
  return Number.isSafeInteger(ms) && ms > 0 ? unixMs(ms) : null;
};

export const wsIdentifier = (channel: CgWsChannel): string =>
  JSON.stringify({ channel: WS_CHANNEL_NAMES[channel] });

export const wsSubscribeCmd = (channel: CgWsChannel): string =>
  JSON.stringify({ command: "subscribe", identifier: wsIdentifier(channel) });

export const wsUnsubscribeCmd = (channel: CgWsChannel): string =>
  JSON.stringify({ command: "unsubscribe", identifier: wsIdentifier(channel) });

export function wsChannelUpdateCmd(channel: CgWsChannel, keys: readonly string[]): string {
  let payload: Record<string, unknown>;
  if (channel === "C1") {
    payload = { coin_id: [...keys], vs_currencies: ["usd"], action: "set_tokens" };
  } else if (channel === "G1") {
    payload = { "network_id:token_addresses": [...keys], action: "set_tokens" };
  } else if (channel === "G2") {
    payload = { "network_id:pool_addresses": [...keys], action: "set_pools" };
  } else {
    const networks = new Set<string>();
    const events = new Set<string>();
    for (const key of keys) {
      const [net, ev] = key.split(":");
      if (net) networks.add(net);
      if (ev) events.add(ev);
      else for (const d of DEFAULT_G4_EVENTS) events.add(d);
    }
    payload = {
      network_ids: [...networks],
      event_types: [...events],
      action: "set_filter",
    };
  }
  return JSON.stringify({
    command: "message",
    identifier: wsIdentifier(channel),
    data: JSON.stringify(payload),
  });
}

function parseEvent(msg: Record<string, unknown>): CgWsEvent | null {
  const c = msg["c"];
  if (c === "C1") {
    const coinId = str(msg["i"]);
    const price = pos(msg["p"]);
    const ts = tsMs(msg["t"]);
    if (coinId === null || price === null || ts === null) return null;
    return {
      channel: "C1",
      coinId,
      vsCurrency: str(msg["vs"]) ?? "usd",
      price,
      change24hPct: num(msg["pp"]),
      marketCap: nonNeg(msg["m"]),
      volume24h: nonNeg(msg["v"]),
      fdv: nonNeg(msg["fdv"]),
      circulatingSupply: nonNeg(msg["cs"]),
      ts,
    };
  }
  if (c === "G1") {
    const network = str(msg["n"]);
    const tokenAddress = str(msg["ta"]);
    const priceUsd = pos(msg["p"]);
    const ts = tsMs(msg["t"]);
    if (network === null || tokenAddress === null || priceUsd === null || ts === null) return null;
    return {
      channel: "G1",
      network,
      tokenAddress,
      priceUsd,
      change24hPct: num(msg["pp"]),
      marketCapUsd: nonNeg(msg["m"]),
      volume24hUsd: nonNeg(msg["v"]),
      poolReserveUsd: nonNeg(msg["r"]),
      totalReserveUsd: nonNeg(msg["tr"]),
      poolAddress: str(msg["pa"]),
      ts,
    };
  }
  if (c === "G2") {
    const network = str(msg["n"]);
    const poolAddress = str(msg["pa"]);
    const txHash = str(msg["tx"]);
    const ty = msg["ty"];
    const ts = tsMs(msg["t"]);
    if (network === null || poolAddress === null || txHash === null || ts === null) return null;
    const side = ty === "b" || ty === "buy" ? "buy" : ty === "s" || ty === "sell" ? "sell" : null;
    if (side === null) return null;
    return {
      channel: "G2",
      network,
      poolAddress,
      txHash,
      sender: str(msg["txf"]),
      blockNumber: slotOf(msg["bn"]),
      side,
      baseAmount: nonNeg(msg["to"]),
      quoteAmount: nonNeg(msg["toq"]),
      volumeUsd: nonNeg(msg["vo"]),
      priceQuote: pos(msg["pc"]),
      priceUsd: pos(msg["pu"]),
      ts,
    };
  }
  if (c === "G4") {
    const network = str(msg["n"]);
    const tokenAddress = str(msg["ta"]);
    const ty = msg["ty"];
    const ts = tsMs(msg["t"]);
    if (network === null || tokenAddress === null || ts === null) return null;
    if (ty !== "launchpad_new" && ty !== "launchpad_graduated" && ty !== "dex_new") return null;
    return {
      channel: "G4",
      eventType: ty,
      network,
      tokenAddress,
      name: str(msg["tn"]),
      symbol: str(msg["tsy"]),
      poolAddress: str(msg["pa"]),
      launchpadPoolAddress: str(msg["lpa"]),
      ts,
    };
  }
  return null;
}

export function eventMatchKeys(event: CgWsEvent): readonly string[] {
  if (event.channel === "C1") return [event.coinId];
  if (event.channel === "G1") return [`${event.network}:${event.tokenAddress}`];
  if (event.channel === "G2") return [`${event.network}:${event.poolAddress}`];
  return [event.network, `${event.network}:${event.eventType}`];
}

const parseIdentifierChannel = (raw: unknown): CgWsChannel | null => {
  let obj = rec(raw);
  if (obj === null && typeof raw === "string") {
    try {
      obj = rec(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  const ch = str(obj?.["channel"]);
  return ch !== null ? (NAME_TO_CHANNEL.get(ch) ?? null) : null;
};

export function parseWsFrame(raw: unknown): WsFrame {
  const text =
    typeof raw === "string"
      ? raw
      : raw instanceof Uint8Array
        ? new TextDecoder().decode(raw)
        : null;
  if (text === null || text.trim() === "") return { kind: "ignored" };
  let obj: Record<string, unknown> | null;
  try {
    obj = rec(JSON.parse(text));
  } catch {
    return { kind: "ignored" };
  }
  if (obj === null) return { kind: "ignored" };
  const type = obj["type"];
  if (type === "ping" || type === "pong" || type === "welcome") return { kind: type };
  if (type === "confirm_subscription") {
    return { kind: "confirm", channel: parseIdentifierChannel(obj["identifier"]) };
  }
  const event = parseEvent(rec(obj["message"]) ?? obj);
  return event === null ? { kind: "ignored" } : { kind: "event", event };
}
