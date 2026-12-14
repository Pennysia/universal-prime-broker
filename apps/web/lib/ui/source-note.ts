/**
 * The source note behind a number (design 3.2): where it came from, and for a report
 * reference, how it was found. Rendered as a hover title on the number and as text in the
 * fill drawer.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { SourceId, SourceRef } from "@upb/core/model/observed";
import type { ReferenceEvidence, ReferenceMethod } from "@upb/core/model/report";

export function sourceName(id: SourceId): string {
  switch (id) {
    case "coingecko":
      return "CoinGecko";
    case "geckoterminal":
      return "GeckoTerminal";
    case "solana-rpc":
      return "Solana RPC";
    case "jupiter":
      return "Jupiter";
    case "raptor":
      return "Raptor";
    case "raydium":
      return "Raydium";
    case "zerox":
      return "0x";
    case "titan":
      return "Titan";
    case "okx":
      return "OKX";
    case "dflow":
      return "DFlow";
    case "bitget":
      return "Bitget Wallet";
    case "binance":
      return "Binance Wallet";
    case "hashflow":
      return "Hashflow";
    case "liquidmesh":
      return "LiquidMesh";
    case "jupiterz":
      return "JupiterZ";
    case "oneinch":
      return "1inch";
    case "delora":
      return "Delora";
    case "sunrise":
      return "Sunrise";
    case "lifi":
      return "LI.FI";
    case "relay":
      return "Relay";
    case "debridge":
      return "deBridge DLN";
    case "rubic":
      return "Rubic";
    case "rango":
      return "Rango";
    case "rocketx":
      return "RocketX";
    case "raydium_cpmm":
      return "Raydium CPMM";
    case "raydium_amm":
      return "Raydium AMM v4";
    case "raydium_clmm":
      return "Raydium CLMM";
    case "orca":
      return "Orca Whirlpool";
    case "meteora_dlmm":
      return "Meteora DLMM";
    case "meteora_damm_v2":
      return "Meteora DAMM v2";
    case "meteora_damm_v1":
      return "Meteora DAMM v1";
    case "meteora_dbc":
      return "Meteora DBC";
    case "pumpswap":
      return "PumpSwap";
    case "pumpfun":
      return "Pump.fun";
    case "launchlab":
      return "Raydium LaunchLab";
    case "pancakeswap":
      return "PancakeSwap";
    case "byreal":
      return "Byreal";
    case "saber":
      return "Saber";
    case "sanctum":
      return "Sanctum";
    case "sanctum_infinity":
      return "Sanctum Infinity";
    case "manifest":
      return "Manifest";
    case "archer":
      return "Archer";
    case "deriverse":
      return "Deriverse";
    case "dooar":
      return "DOOAR";
    case "metadao":
      return "MetaDAO";
    case "omnipair":
      return "Omnipair";
  }
}

export function methodLabel(method: ReferenceMethod): string {
  switch (method) {
    case "pair_1s":
      return "Pair candle, 1 s";
    case "pair_1m":
      return "Pair candle, 1 m";
    case "usd_1s":
      return "USD legs, 1 s";
    case "usd_1m":
      return "USD legs, 1 m";
    case "prior_trade":
      return "Prior trade";
  }
}

/** "12:03:00 UTC": a time of day, always in UTC so every reader sees the same text. */
export function utcTime(t: UnixMs): string {
  return `${new Date(t).toISOString().slice(11, 19)} UTC`;
}

/** "GeckoTerminal · GT pool OHLCV minute". */
export function sourceLine(source: SourceRef): string {
  return `${sourceName(source.id)} · ${source.endpoint}`;
}

/** The evidence parts in reading order, e.g. ["Pair candle, 1 m", "start 12:03:00 UTC", …]. */
export function evidenceParts(evidence: ReferenceEvidence): string[] {
  const parts = [methodLabel(evidence.method)];
  if (evidence.lastCandleStart !== null) {
    const what = evidence.timeframe === "trade" ? "trade" : "start";
    parts.push(`${what} ${utcTime(evidence.lastCandleStart)}`);
  }
  parts.push(`${evidence.pools.length === 1 ? "1 pool" : `${evidence.pools.length} pools`}`);
  parts.push(`${evidence.distinctPrices} distinct prices`);
  if (evidence.steppedBackFrom !== null) parts.push("stepped back past own swap");
  return parts;
}

/** One line for a `title`: the source, then the evidence when there is any. */
export function sourceNoteText(source: SourceRef, evidence: ReferenceEvidence | null = null) {
  const parts = [sourceLine(source)];
  if (evidence !== null) parts.push(...evidenceParts(evidence));
  return parts.join(" · ");
}
