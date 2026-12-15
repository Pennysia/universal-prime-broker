/**
 * Client-side cached fetcher for `GET /api/v1/tokens/:key/intel` plus pure During-Trade
 * alert evaluation combining CoinGecko onchain risk data with live order sizing/leverage.
 * Memory-only single-flight cache (2m) so BuyBox and Safety tab share one fetch per token.
 */
import { parseDecimal } from "@upb/core/decimal";
import { formatBps, rawToUsd } from "@upb/core/format";
import type { CentiBps } from "@upb/core/model/amount";
import type { IntelSeverity, TokenIntelAlert, TokenIntelPayload } from "./token-intel-types";

export type {
  GtScoreDetails,
  HolderDistribution,
  HoldersChartWire,
  IntelRiskLevel,
  IntelSeverity,
  TokenIntelAlert,
  TokenIntelPayload,
  TokenOnchainInfo,
  TopTraderWire,
} from "./token-intel-types";

const CLIENT_TTL_MS = 120_000;
const DEEP_CLIENT_TTL_MS = 300_000;
const intelCache = new Map<string, { value: TokenIntelPayload; expiresAt: number }>();
const inflight = new Map<string, Promise<TokenIntelPayload | null>>();

export function clearTokenIntelCache(): void {
  intelCache.clear();
  inflight.clear();
}

/** Fetches and memoizes `/api/v1/tokens/:key/intel` (opt-in `?deep=1` & optional `days=7|30`). */
export function fetchTokenIntelCached(
  key: string,
  fetchFn: typeof fetch = fetch,
  opts?: { readonly deep?: boolean; readonly days?: "7" | "30" },
): Promise<TokenIntelPayload | null> {
  const norm = key.trim();
  if (norm.length === 0) return Promise.resolve(null);
  const deep = opts?.deep === true;
  const days = opts?.days === "30" ? "30" : "7";
  const cacheKey = deep ? `deep:${days}:${norm}` : norm;
  const now = Date.now();
  const cached = intelCache.get(cacheKey);
  if (cached !== undefined && cached.expiresAt > now) {
    return Promise.resolve(cached.value);
  }
  const existing = inflight.get(cacheKey);
  if (existing !== undefined) return existing;

  const qs = deep ? (days === "30" ? "?deep=1&days=30" : "?deep=1") : "";
  const url = `/api/v1/tokens/${encodeURIComponent(norm)}/intel${qs}`;
  const task = fetchFn(url, {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as TokenIntelPayload | null;
      if (body === null || typeof body.mint !== "string") return null;
      if (body.reason === null) {
        const ttl = deep ? DEEP_CLIENT_TTL_MS : CLIENT_TTL_MS;
        const entry = { value: body, expiresAt: Date.now() + ttl };
        intelCache.set(cacheKey, entry);
        const mintKey = deep ? `deep:${days}:${body.mint}` : body.mint;
        if (mintKey !== cacheKey) intelCache.set(mintKey, entry);
      }
      return body;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(cacheKey);
    });

  inflight.set(cacheKey, task);
  return task;
}

export interface LiveOrderContext {
  readonly intel: TokenIntelPayload | null;
  readonly orderUsd: number | null;
  readonly slippageBps: number;
  readonly change24hPct: number | null;
  readonly isPerp: boolean;
  readonly leverage: number;
  readonly vsMarketCentiBps: CentiBps | null;
}

/** Computes reactive During-Trade alerts from CoinGecko intelligence + live order parameters. */
export function evaluateLiveOrderAlerts(ctx: LiveOrderContext): readonly TokenIntelAlert[] {
  const out: TokenIntelAlert[] = [];
  const { intel, orderUsd, slippageBps, change24hPct, isPerp, leverage, vsMarketCentiBps } = ctx;

  if (
    !isPerp &&
    orderUsd !== null &&
    orderUsd > 0 &&
    intel?.topPoolReserveUsd !== null &&
    intel?.topPoolReserveUsd !== undefined &&
    intel.topPoolReserveUsd > 0
  ) {
    const sharePct = (orderUsd / intel.topPoolReserveUsd) * 100;
    if (sharePct >= 5) {
      out.push({
        code: "order_size_high_impact",
        severity: "danger",
        title: `Order is ${sharePct.toFixed(1)}% of top pool reserve`,
        detail: "Large order relative to deepest DEX pool — consider splitting or checking depth.",
      });
    } else if (sharePct >= 1.5) {
      out.push({
        code: "order_size_moderate_impact",
        severity: "warn",
        title: `Order is ${sharePct.toFixed(1)}% of top pool reserve`,
        detail: "Review multi-venue quotes carefully for price impact.",
      });
    }
  }

  const absMove =
    change24hPct !== null && Number.isFinite(change24hPct) ? Math.abs(change24hPct) : null;
  if (absMove !== null && absMove >= 15 && change24hPct !== null) {
    const sign = change24hPct >= 0 ? "+" : "";
    out.push({
      code: "high_24h_volatility",
      severity: "warn",
      title: `Elevated 24h volatility (${sign}${change24hPct.toFixed(1)}%)`,
      detail: "Rapid price movement increases slippage and execution drift.",
    });
  }

  if (!isPerp) {
    if (slippageBps > 300) {
      out.push({
        code: "wide_slippage",
        severity: "warn",
        title: `Wide slippage cap (${(slippageBps / 100).toFixed(1)}%)`,
        detail: "High max slippage increases exposure to unfavorable fills.",
      });
    } else if (absMove !== null && absMove >= 12 && slippageBps <= 30) {
      out.push({
        code: "tight_slippage_volatile",
        severity: "info",
        title: `Tight slippage (${(slippageBps / 100).toFixed(2)}%) in fast market`,
        detail: "Transaction may revert if price shifts before landing.",
      });
    }
    if (vsMarketCentiBps !== null) {
      if (vsMarketCentiBps <= -1500n) {
        const gain = formatBps(-vsMarketCentiBps as CentiBps);
        out.push({
          code: "quote_beats_reference",
          severity: "ok",
          title: `Quote beats CoinGecko ref by ${gain}`,
          detail: "Selected venue currently improves on CoinGecko spot reference price.",
        });
      } else if (vsMarketCentiBps >= 10_000n) {
        out.push({
          code: "quote_lags_reference",
          severity: "warn",
          title: `Quote ${formatBps(vsMarketCentiBps)} behind CoinGecko ref`,
          detail: "Inspect competing venues or reduce trade size before signing.",
        });
      }
    }
  } else {
    if (leverage >= 5 && absMove !== null && absMove >= 10) {
      out.push({
        code: "perp_leverage_volatility",
        severity: "danger",
        title: `${leverage}x leverage in ${absMove.toFixed(1)}% 24h swing`,
        detail: "Elevated liquidation proximity; verify margin buffer before opening.",
      });
    } else if (leverage >= 10) {
      out.push({
        code: "perp_high_leverage",
        severity: "warn",
        title: `High perp leverage (${leverage}x)`,
        detail: "Monitor funding rates and liquidation price across venues.",
      });
    }
  }

  return out;
}

const ORDER_ESTIMATE_SCALE = 9;

function normalizeEstimateDecimal(raw: string): string {
  const dot = raw.indexOf(".");
  if (dot === -1) return raw;
  const frac = raw.slice(dot + 1);
  if (frac.length <= ORDER_ESTIMATE_SCALE) return raw;
  return `${raw.slice(0, dot + 1)}${frac.slice(0, ORDER_ESTIMATE_SCALE)}`;
}

/** Computes approximate USD notional of a spot or perp order using exact bigint parsing. */
export function computeOrderUsd(
  isSpot: boolean,
  amountStr: string,
  payPriceUsd: number | null,
  perpCollateralStr: string | undefined,
  leverage: number,
): number | null {
  const text = (isSpot ? amountStr : (perpCollateralStr ?? "")).trim();
  if (text.length === 0) return null;
  const parsed = parseDecimal(normalizeEstimateDecimal(text), ORDER_ESTIMATE_SCALE);
  if (!parsed.ok || parsed.value <= 0n) return null;
  if (!isSpot) {
    const collatUsd = rawToUsd(parsed.value, ORDER_ESTIMATE_SCALE, 1);
    return collatUsd !== null && Number.isFinite(leverage) && leverage > 0
      ? collatUsd * leverage
      : null;
  }
  return rawToUsd(parsed.value, ORDER_ESTIMATE_SCALE, payPriceUsd);
}

/** Severity rank for sorting alerts from most critical to informational. */
export function severityRank(s: IntelSeverity): number {
  switch (s) {
    case "danger":
      return 0;
    case "warn":
      return 1;
    case "info":
      return 2;
    case "ok":
      return 3;
  }
}
