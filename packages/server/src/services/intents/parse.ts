/**
 * Strict fail-closed response parsers for the 4 cross-chain & Solana intent solvers:
 * Mayan v3 (Swift/MCTP), deBridge DLN, LI.FI, and Relay.
 * Zero synthesized amounts; raw token amounts are always canonical positive bigint strings.
 */
import { parseDecimal, plainDecimalFromNumber } from "@upb/core/decimal";
import type { UnixMs } from "@upb/core/model/amount";
import {
  INDICATIVE_EVM_WALLET,
  INDICATIVE_SOLANA_WALLET,
  type IntentChainConfig,
  type IntentOffer,
  type IntentQuoteRequest,
  isValidWalletForChain,
} from "./chains";

export const MAYAN_QUOTE_URL = "https://price-api.mayan.finance/v3/quote";
export const DEBRIDGE_BASE_URL = "https://dln.debridge.finance";
export const LIFI_QUOTE_URL = "https://li.quest/v1/quote";
export const RELAY_QUOTE_URL = "https://api.relay.link/quote";

const RAW_INT_RE = /^[1-9]\d{0,35}$/;

function bpsScale(bps: number, digits: 2 | 4): string {
  const n = BigInt(Math.max(0, Math.trunc(bps)));
  const div = digits === 4 ? 10_000n : 100n;
  const whole = n / div;
  const frac = (n % div).toString().padStart(digits, "0").replace(/0+$/, "");
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

export function addressForChain(chain: IntentChainConfig, wallet: string | null): string {
  if (wallet !== null && isValidWalletForChain(chain, wallet)) return wallet;
  return chain.kind === "solana" ? INDICATIVE_SOLANA_WALLET : INDICATIVE_EVM_WALLET;
}

export function buildMayanUrl(
  req: IntentQuoteRequest,
  from: IntentChainConfig,
  to: IntentChainConfig,
  apiKey?: string | null,
): string {
  const url = new URL(MAYAN_QUOTE_URL);
  url.searchParams.set("amountIn64", req.amount);
  url.searchParams.set("fromToken", req.fromToken);
  url.searchParams.set("fromChain", from.mayan);
  url.searchParams.set("toToken", req.toToken);
  url.searchParams.set("toChain", to.mayan);
  url.searchParams.set("slippageBps", String(req.slippageBps));
  url.searchParams.set("swift", "true");
  url.searchParams.set("mctp", "true");
  url.searchParams.set("sdkVersion", "16_1_0");
  if (apiKey != null && apiKey.trim() !== "") url.searchParams.set("apiKey", apiKey.trim());
  return url.toString();
}

export function buildDebridgeUrl(
  req: IntentQuoteRequest,
  from: IntentChainConfig,
  to: IntentChainConfig,
): string {
  const sameChain = from.id === to.id;
  const url = new URL(
    sameChain
      ? `${DEBRIDGE_BASE_URL}/v1.0/chain/estimation`
      : `${DEBRIDGE_BASE_URL}/v1.0/dln/order/create-tx`,
  );
  if (sameChain) {
    url.searchParams.set("chainId", String(from.debridge));
    url.searchParams.set("tokenIn", req.fromToken);
    url.searchParams.set("tokenInAmount", req.amount);
    url.searchParams.set("tokenOut", req.toToken);
    url.searchParams.set("slippage", bpsScale(req.slippageBps, 2));
  } else {
    url.searchParams.set("srcChainId", String(from.debridge));
    url.searchParams.set("srcChainTokenIn", req.fromToken);
    url.searchParams.set("srcChainTokenInAmount", req.amount);
    url.searchParams.set("dstChainId", String(to.debridge));
    url.searchParams.set("dstChainTokenOut", req.toToken);
    url.searchParams.set("dstChainTokenOutAmount", "auto");
    url.searchParams.set("prependOperatingExpenses", "true");
  }
  return url.toString();
}

export function buildLifiUrl(
  req: IntentQuoteRequest,
  from: IntentChainConfig,
  to: IntentChainConfig,
): string {
  const url = new URL(LIFI_QUOTE_URL);
  url.searchParams.set("fromChain", from.lifi);
  url.searchParams.set("toChain", to.lifi);
  url.searchParams.set("fromToken", req.fromToken);
  url.searchParams.set("toToken", req.toToken);
  url.searchParams.set("fromAmount", req.amount);
  url.searchParams.set("fromAddress", addressForChain(from, req.wallet));
  url.searchParams.set("toAddress", addressForChain(to, req.wallet));
  url.searchParams.set("slippage", bpsScale(req.slippageBps, 4));
  if (from.kind === "solana") url.searchParams.set("svmTransactionVersion", "0");
  return url.toString();
}

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function rawIntStr(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return RAW_INT_RE.test(trimmed) ? trimmed : null;
}

function scaledDecimalToRaw(v: unknown, decimals: number): string | null {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  const text =
    typeof v === "string" ? v.trim() : typeof v === "number" ? plainDecimalFromNumber(v) : null;
  if (text === null) return null;
  const parsed = parseDecimal(text, decimals, "truncate");
  return parsed.ok && parsed.value > 0n ? parsed.value.toString() : null;
}

function nonNegNum(v: unknown): number | null {
  const n =
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function usdFeeStr(v: unknown): string | null {
  const n = nonNegNum(v);
  return n === null ? null : n.toFixed(4).replace(/\.?0+$/, "");
}

/** Parses Mayan v3 `GET /v3/quote` (`{ quotes: [...] }` or `[...]`), picking highest raw output. */
export function parseMayanQuote(json: unknown, observedAt: UnixMs): IntentOffer | null {
  const list = Array.isArray(json) ? json : asObj(json)?.["quotes"];
  if (!Array.isArray(list) || list.length === 0) return null;

  let best: IntentOffer | null = null;
  for (const row of list) {
    const q = asObj(row);
    if (q === null) continue;
    const toDecimals = nonNegNum(asObj(q["toToken"])?.["decimals"]);
    const amountOutRaw =
      rawIntStr(q["expectedAmountOutBaseUnits"]) ??
      rawIntStr(q["expectedAmountOut64"]) ??
      (toDecimals !== null ? scaledDecimalToRaw(q["expectedAmountOut"], toDecimals) : null);
    if (amountOutRaw === null) continue;

    const minOutRaw =
      rawIntStr(q["minAmountOut64"]) ??
      (toDecimals !== null ? scaledDecimalToRaw(q["minAmountOut"], toDecimals) : null);
    const etaRaw = nonNegNum(q["etaSeconds"]) ?? nonNegNum(q["eta"]);
    const protocol =
      typeof q["type"] === "string" && q["type"].trim().length > 0
        ? `Mayan ${q["type"].trim()}`
        : "Mayan Swift";
    const feeUsd = usdFeeStr(q["bridgeFee"]) ?? usdFeeStr(q["clientRelayerFeeSuccess"]);

    const offer: IntentOffer = {
      solver: "mayan",
      routeLabel: protocol,
      amountOutRaw,
      minOutRaw,
      etaSec: etaRaw !== null ? Math.round(etaRaw) : null,
      feeUsd,
      protocol,
      observedAt,
    };
    if (best === null || BigInt(offer.amountOutRaw) > BigInt(best.amountOutRaw)) {
      best = offer;
    }
  }
  return best;
}

/** Parses deBridge DLN cross-chain (`/dln/order/create-tx`) or same-chain (`/chain/estimation`). */
export function parseDebridgeIntentQuote(
  json: unknown,
  isSameChain: boolean,
  observedAt: UnixMs,
): IntentOffer | null {
  const root = asObj(json);
  const est = asObj(root?.["estimation"]);
  if (root === null || est === null) return null;

  const outObj = isSameChain ? asObj(est["tokenOut"]) : asObj(est["dstChainTokenOut"]);
  if (outObj === null) return null;

  const amountOutRaw = rawIntStr(outObj["amount"]);
  if (amountOutRaw === null) return null;
  const minOutRaw =
    rawIntStr(outObj["minAmount"]) ?? rawIntStr(outObj["recommendedAmount"]) ?? null;
  const etaRaw = nonNegNum(asObj(root["order"])?.["approximateFulfillmentDelay"]);
  const feeUsd = usdFeeStr(root["protocolFeeApproximateUsdValue"]);

  return {
    solver: "debridge",
    routeLabel: isSameChain ? "deBridge Same-Chain" : "deBridge DLN",
    amountOutRaw,
    minOutRaw,
    etaSec: etaRaw !== null ? Math.round(etaRaw) : isSameChain ? 1 : null,
    feeUsd,
    protocol: "deBridge DLN",
    observedAt,
  };
}

/** Parses LI.FI `GET /v1/quote` (same-chain Solana or cross-chain). */
export function parseLifiIntentQuote(json: unknown, observedAt: UnixMs): IntentOffer | null {
  const root = asObj(json);
  const est = asObj(root?.["estimate"]);
  if (root === null || est === null) return null;

  const amountOutRaw = rawIntStr(est["toAmount"]);
  if (amountOutRaw === null) return null;
  const minOutRaw = rawIntStr(est["toAmountMin"]);
  const etaRaw = nonNegNum(est["executionDuration"]);
  const toolNameRaw = asObj(root["toolDetails"])?.["name"] ?? root["tool"] ?? est["tool"];
  const toolName =
    typeof toolNameRaw === "string" && toolNameRaw.trim().length > 0 ? toolNameRaw.trim() : "LI.FI";

  let feeSum = 0;
  let hasFee = false;
  const fees = est["feeCosts"];
  if (Array.isArray(fees)) {
    for (const f of fees) {
      const n = nonNegNum(asObj(f)?.["amountUSD"]);
      if (n !== null) {
        feeSum += n;
        hasFee = true;
      }
    }
  }

  return {
    solver: "lifi",
    routeLabel: `LI.FI (${toolName})`,
    amountOutRaw,
    minOutRaw,
    etaSec: etaRaw !== null ? Math.round(etaRaw) : null,
    feeUsd: hasFee ? usdFeeStr(feeSum) : null,
    protocol: toolName,
    observedAt,
  };
}

/** Parses Relay `POST /quote` (same-chain Solana or cross-chain). */
export function parseRelayIntentQuote(json: unknown, observedAt: UnixMs): IntentOffer | null {
  const root = asObj(json);
  const details = asObj(root?.["details"]);
  const curOut = asObj(details?.["currencyOut"]);
  if (root === null || details === null || curOut === null) return null;

  const amountOutRaw = rawIntStr(curOut["amount"]);
  if (amountOutRaw === null) return null;
  const minOutRaw = rawIntStr(curOut["minimumAmount"]);
  const etaRaw = nonNegNum(details["timeEstimate"]);
  const opRaw = details["operation"];
  const protocol =
    typeof opRaw === "string" && opRaw.trim().length > 0 ? `Relay ${opRaw.trim()}` : "Relay";

  const fees = asObj(root["fees"]);
  const relayerFee = nonNegNum(asObj(fees?.["relayer"])?.["amountUsd"]);
  const gasFee = nonNegNum(asObj(fees?.["gas"])?.["amountUsd"]);
  const feeUsd =
    relayerFee !== null || gasFee !== null ? usdFeeStr((relayerFee ?? 0) + (gasFee ?? 0)) : null;

  return {
    solver: "relay",
    routeLabel: protocol,
    amountOutRaw,
    minOutRaw,
    etaSec: etaRaw !== null ? Math.round(etaRaw) : null,
    feeUsd,
    protocol,
    observedAt,
  };
}
