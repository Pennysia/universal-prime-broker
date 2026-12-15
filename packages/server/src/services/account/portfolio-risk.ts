/**
 * Portfolio Overhang, Authority Risk & 1-Click Perp Hedge API (`GET /api/v1/account/risk?wallet=...`).
 * Audits the wallet's top 10 holdings on-demand via memory-cached `cg.coinSupplyBreakdown`,
 * `cg.solanaTokenInfo`, RugCheck summary, and live perp venue quotes. Fails closed on missing data
 * and never persists CoinGecko data to disk (Rule 3, 6, 12, 13).
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import {
  isAddress,
  type Mint,
  type TokenInfo,
  wallet as toWallet,
  type Wallet,
} from "@upb/core/model/amount";
import type { Clock, FetchFn } from "@upb/core/model/runtime";
import { isRegulatedIssuerAsset } from "@upb/core/screener-gates";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { json } from "../../http/respond";
import type { Route, Schema } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import type { PortfolioHolding, PortfolioView } from "./portfolio";
import {
  evaluateHoldingFlags,
  extractSupplyOverhang,
  MAX_AUDITED_HOLDINGS,
  type PerpHedgeMarketQuote,
  PORTFOLIO_RISK_ROUTE_PATH,
  type PortfolioHoldingRisk,
  type PortfolioRiskResponse,
  type PortfolioRugCheckSummary,
  selectCheapestShortHedge,
} from "./portfolio-risk-types";

export type { PerpHedgeMarketQuote, PortfolioRiskResponse } from "./portfolio-risk-types";

const RUGCHECK_BASE = "https://api.rugcheck.xyz/v1/tokens";
const RUGCHECK_TIMEOUT_MS = 4_500;
const RUGCHECK_FRESH_MS = 15 * 60_000;
const RUGCHECK_STALE_MS = 60 * 60_000;

export interface PortfolioRiskRouteDeps {
  readonly clock: Clock;
  readonly loadPortfolio: (owner: Wallet, signal: AbortSignal) => Promise<PortfolioView>;
  readonly coingecko?: Partial<
    Pick<CoinGeckoExtras, "coinSupplyBreakdown" | "solanaTokenInfo" | "solanaPlatformIndex">
  >;
  readonly cache?: SwrCacheFactory;
  readonly fetch?: FetchFn;
  readonly tokens?: readonly TokenInfo[];
  readonly listPerpMarkets?: (signal: AbortSignal) => Promise<readonly PerpHedgeMarketQuote[]>;
}

const RISK_QUERY_SCHEMA: Schema<{ wallet: Wallet }> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["query must be an object"] };
    }
    const q = input as Record<string, unknown>;
    for (const key of Object.keys(q)) {
      if (key !== "wallet") return { ok: false, issues: [`unknown query parameter: ${key}`] };
    }
    const rawWallet = typeof q["wallet"] === "string" ? q["wallet"].trim() : "";
    if (!isAddress(rawWallet)) {
      return { ok: false, issues: ["wallet must be a valid Solana address"] };
    }
    return { ok: true, value: { wallet: toWallet(rawWallet) } };
  },
};

function nonNegNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function cleanStr(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function parseRugCheckSummary(body: unknown): PortfolioRugCheckSummary | null {
  if (typeof body !== "object" || body === null) return null;
  const rec = body as Record<string, unknown>;
  const score = nonNegNum(rec["score"]);
  const scoreNormalised = nonNegNum(rec["score_normalised"]);
  const lpLockedPct = nonNegNum(rec["lpLockedPct"]);
  const rawRisks = Array.isArray(rec["risks"]) ? rec["risks"] : [];
  let dangerCount = 0;
  let warnCount = 0;
  let topRisk: string | null = null;
  for (const item of rawRisks) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const name = cleanStr(r["name"]);
    if (name === null) continue;
    const level = cleanStr(r["level"])?.toLowerCase();
    if (level === "danger" || level === "error") {
      dangerCount += 1;
      if (topRisk === null) topRisk = name;
    } else if (level === "warn" || level === "warning") {
      warnCount += 1;
    }
  }
  if (score === null && scoreNormalised === null && dangerCount === 0 && warnCount === 0) {
    return null;
  }
  return { score, scoreNormalised, lpLockedPct, dangerCount, warnCount, topRisk };
}

function createRugCheckLoader(fetchFn: FetchFn | undefined, cache: SwrCacheFactory | undefined) {
  const swr = cache?.create<PortfolioRugCheckSummary | null>("account.risk.rugcheck", {
    freshMs: RUGCHECK_FRESH_MS,
    staleMs: RUGCHECK_STALE_MS,
    maxEntries: 256,
  });

  async function fetchOnce(
    mint: Mint,
    signal: AbortSignal,
  ): Promise<PortfolioRugCheckSummary | null> {
    if (fetchFn === undefined) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), RUGCHECK_TIMEOUT_MS);
    const combined = AbortSignal.any([signal, ctrl.signal]);
    try {
      const res = await fetchFn(`${RUGCHECK_BASE}/${encodeURIComponent(mint)}/report/summary`, {
        headers: { accept: "application/json" },
        signal: combined,
      });
      if (!res.ok) return null;
      return parseRugCheckSummary((await res.json()) as unknown);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return async (mint: Mint, signal: AbortSignal): Promise<PortfolioRugCheckSummary | null> => {
    if (fetchFn === undefined) return null;
    if (swr === undefined) return fetchOnce(mint, signal);
    const result = await swr.get(mint, () => fetchOnce(mint, signal));
    if (result === null) swr.delete(mint);
    return result;
  };
}

/** Creates the public `GET /api/v1/account/risk?wallet=...` route. */
export function createPortfolioRiskRoute(
  deps: PortfolioRiskRouteDeps,
): Route<{ wallet: Wallet }, unknown, Response> {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const tokenByMint = new Map<string, TokenInfo>();
  for (const t of tokens) tokenByMint.set(t.mint, t);
  const loadRugCheck = createRugCheckLoader(deps.fetch, deps.cache);

  async function auditHolding(
    holding: PortfolioHolding,
    perpMarkets: readonly PerpHedgeMarketQuote[],
    signal: AbortSignal,
  ): Promise<PortfolioHoldingRisk> {
    const token = tokenByMint.get(holding.mint);
    const cg = deps.coingecko;

    const tokenInfoPromise =
      cg?.solanaTokenInfo !== undefined
        ? cg.solanaTokenInfo.load(holding.mint, "interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }))
        : Promise.resolve({ ok: false as const, reason: "unavailable" as const, retryAt: null });

    const rugPromise = loadRugCheck(holding.mint, signal).catch(() => null);

    const directCoinId = token?.coingeckoId ?? null;
    const initialSupplyPromise =
      directCoinId !== null && cg?.coinSupplyBreakdown !== undefined
        ? cg.coinSupplyBreakdown(directCoinId, "interactive").catch(() => ({
            ok: false as const,
            reason: "unreachable" as const,
            retryAt: null,
          }))
        : null;

    const [tokenInfoRes, rugCheck, initialSupplyRes] = await Promise.all([
      tokenInfoPromise,
      rugPromise,
      initialSupplyPromise ?? Promise.resolve(null),
    ]);

    const info = tokenInfoRes.ok ? tokenInfoRes.value : null;
    const tokenInfoReason = tokenInfoRes.ok ? null : tokenInfoRes.reason;

    let supplyRes = initialSupplyRes;
    const resolvedCoinId = directCoinId ?? info?.coingeckoCoinId ?? null;
    if (supplyRes === null && resolvedCoinId !== null && cg?.coinSupplyBreakdown !== undefined) {
      supplyRes = await cg.coinSupplyBreakdown(resolvedCoinId, "interactive").catch(() => ({
        ok: false as const,
        reason: "unreachable" as const,
        retryAt: null,
      }));
    }

    const supplyData = supplyRes?.ok ? supplyRes.value : null;
    const supplyReason =
      resolvedCoinId === null
        ? "no_coingecko_id"
        : cg?.coinSupplyBreakdown === undefined
          ? "unavailable"
          : supplyRes !== null && !supplyRes.ok
            ? supplyRes.reason
            : null;

    const overhang = extractSupplyOverhang(supplyData);
    const mintAuthority = info?.mintAuthority ?? null;
    const freezeAuthority = info?.freezeAuthority ?? null;
    const regulatedIssuer = isRegulatedIssuerAsset(token);
    const isHoneypot = info?.isHoneypot ?? null;
    const gtScore = info?.gtScore ?? null;
    const top10HolderPct = info?.holderDistribution?.top10Pct ?? null;
    const perpHedge = selectCheapestShortHedge(holding.symbol, perpMarkets);
    const { flags, severity } = evaluateHoldingFlags({
      nonCirculatingOverhangPct: overhang.nonCirculatingOverhangPct,
      mintAuthority,
      freezeAuthority,
      isRegulatedIssuer: regulatedIssuer,
      isHoneypot,
      gtScore,
      rugCheck,
    });

    return {
      mint: holding.mint,
      symbol: holding.symbol,
      name: holding.name,
      valueUsd: holding.valueUsd,
      ...overhang,
      supplyReason,
      mintAuthority,
      freezeAuthority,
      regulatedIssuer,
      isHoneypot,
      gtScore,
      top10HolderPct,
      tokenInfoReason,
      rugCheck,
      perpHedge,
      flags,
      severity,
    };
  }

  return {
    method: "GET",
    path: PORTFOLIO_RISK_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    query: RISK_QUERY_SCHEMA,
    cache: "no-store",
    deadlineMs: 10_000,
    async handler(ctx) {
      const owner = ctx.query.wallet;
      const [portfolio, perpMarkets] = await Promise.all([
        deps.loadPortfolio(owner, ctx.signal),
        deps.listPerpMarkets
          ? deps.listPerpMarkets(ctx.signal).catch(() => [] as readonly PerpHedgeMarketQuote[])
          : Promise.resolve([] as readonly PerpHedgeMarketQuote[]),
      ]);

      const topHoldings = portfolio.holdings.slice(0, MAX_AUDITED_HOLDINGS);
      const audited = await Promise.all(
        topHoldings.map((h) => auditHolding(h, perpMarkets, ctx.signal)),
      );

      const body: PortfolioRiskResponse = {
        wallet: owner,
        observedAt: deps.clock.now(),
        summary: {
          auditedCount: audited.length,
          totalHoldings: portfolio.holdings.length,
          highOverhangCount: audited.filter(
            (h) => h.nonCirculatingOverhangPct !== null && h.nonCirculatingOverhangPct >= 40,
          ).length,
          authorityRiskCount: audited.filter(
            (h) =>
              h.isHoneypot === "yes" ||
              (!h.regulatedIssuer && (h.mintAuthority === "yes" || h.freezeAuthority === "yes")),
          ).length,
          rugDangerCount: audited.filter((h) => h.rugCheck !== null && h.rugCheck.dangerCount > 0)
            .length,
          hedgeableCount: audited.filter((h) => h.perpHedge !== null).length,
        },
        holdings: audited,
      };
      return json(body, 200, "no-store");
    },
  };
}
