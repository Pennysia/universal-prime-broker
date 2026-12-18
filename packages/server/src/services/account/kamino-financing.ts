/**
 * Live Prime Financing & Yield Intelligence powered by Kamino Lend Main Market (keyless API,
 * verified live 2026-12-19):
 *   GET /api/v1/account/financing[?wallet=<solanaPubkey>]
 *
 * - Deduplicates multiple reserves per mint by highest `totalSupplyUsd` (e.g., canonical $74M
 *   USDC reserve over legacy dust reserves).
 * - Never synthesizes APYs or borrow limits: missing/failed upstream returns explicit `null`s.
 */
import type { UnixMs, Wallet } from "@upb/core/model/amount";
import type { Clock, FetchFn } from "@upb/core/model/runtime";
import { errorOf, json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import type { PortfolioView } from "./portfolio";
import { parseWalletParam } from "./schemas";

export const KAMINO_MAIN_MARKET = "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF";
export const KAMINO_API_BASE = "https://api.kamino.finance";
export const FINANCING_ROUTE_PATH = "/api/v1/account/financing";

const TRACKED_MINTS = new Set([
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "So11111111111111111111111111111111111111112", // SOL
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", // JupSOL
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", // cbBTC
]);

const RESERVES_FRESH_MS = 5 * 60_000;
const RESERVES_STALE_MS = 15 * 60_000;
const FETCH_TIMEOUT_MS = 4_500;

export interface KaminoReserveRate {
  readonly symbol: string;
  readonly mint: string;
  readonly supplyApyPct: number | null;
  readonly borrowApyPct: number | null;
  readonly maxLtvPct: number | null;
  readonly totalSupplyUsd: number | null;
  readonly totalBorrowUsd: number | null;
}

export interface WalletKaminoPosition {
  readonly depositsUsd: number;
  readonly borrowsUsd: number;
  readonly ltvPct: number | null;
  readonly borrowLimitUsd: number | null;
}

export interface FinancingResponse {
  readonly source: "kamino";
  readonly market: string;
  readonly observedAt: UnixMs;
  readonly reserves: readonly KaminoReserveRate[];
  readonly wallet: Wallet | null;
  readonly estimatedBorrowPowerUsd: number | null;
  readonly kaminoPosition: WalletKaminoPosition | null;
}

export interface FinancingRouteDeps {
  readonly clock: Clock;
  readonly fetchFn?: FetchFn;
  readonly cache?: SwrCacheFactory;
  readonly baseUrl?: string;
  readonly loadPortfolio?: (owner: Wallet, signal: AbortSignal) => Promise<PortfolioView>;
}

function parseFiniteNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Parses and deduplicates Kamino reserve metrics by highest `totalSupplyUsd` per tracked mint. */
export function parseKaminoReserves(raw: unknown): readonly KaminoReserveRate[] {
  if (!Array.isArray(raw)) return [];
  const bestByMint = new Map<string, KaminoReserveRate>();
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const mint = typeof rec["liquidityTokenMint"] === "string" ? rec["liquidityTokenMint"] : "";
    if (!TRACKED_MINTS.has(mint)) continue;
    const symbol = typeof rec["liquidityToken"] === "string" ? rec["liquidityToken"].trim() : "";
    if (symbol === "") continue;
    const supplyUsd = parseFiniteNum(rec["totalSupplyUsd"]);
    const borrowUsd = parseFiniteNum(rec["totalBorrowUsd"]);
    const supplyApy = parseFiniteNum(rec["supplyApy"]);
    const borrowApy = parseFiniteNum(rec["borrowApy"]);
    const maxLtv = parseFiniteNum(rec["maxLtv"]);
    const candidate: KaminoReserveRate = {
      symbol,
      mint,
      supplyApyPct: supplyApy !== null && supplyApy >= 0 ? round2(supplyApy * 100) : null,
      borrowApyPct: borrowApy !== null && borrowApy >= 0 ? round2(borrowApy * 100) : null,
      maxLtvPct: maxLtv !== null && maxLtv >= 0 ? round2(maxLtv * 100) : null,
      totalSupplyUsd: supplyUsd !== null && supplyUsd >= 0 ? round2(supplyUsd) : null,
      totalBorrowUsd: borrowUsd !== null && borrowUsd >= 0 ? round2(borrowUsd) : null,
    };
    const prev = bestByMint.get(mint);
    if (prev === undefined || (candidate.totalSupplyUsd ?? 0) > (prev.totalSupplyUsd ?? 0)) {
      bestByMint.set(mint, candidate);
    }
  }
  return [...bestByMint.values()].sort(
    (a, b) =>
      (b.supplyApyPct ?? -1) - (a.supplyApyPct ?? -1) ||
      (b.totalSupplyUsd ?? 0) - (a.totalSupplyUsd ?? 0),
  );
}

/** Parses Kamino obligations array into aggregate deposits, borrows, LTV, and borrow limit. */
export function parseKaminoObligations(raw: unknown): WalletKaminoPosition | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let depositsUsd = 0;
  let borrowsUsd = 0;
  let borrowLimitUsd = 0;
  let sawAny = false;
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    const stats = (rec["refreshedStats"] ?? rec["stats"] ?? rec) as Record<string, unknown>;
    const dep = parseFiniteNum(stats["userTotalDeposit"]);
    const bor = parseFiniteNum(stats["userTotalBorrow"]);
    const lim = parseFiniteNum(stats["borrowLimit"]);
    if (dep !== null && dep > 0) {
      depositsUsd += dep;
      sawAny = true;
    }
    if (bor !== null && bor > 0) {
      borrowsUsd += bor;
      sawAny = true;
    }
    if (lim !== null && lim > 0) borrowLimitUsd += lim;
  }
  if (!sawAny) return null;
  return {
    depositsUsd: round2(depositsUsd),
    borrowsUsd: round2(borrowsUsd),
    ltvPct: depositsUsd > 0 ? round2((borrowsUsd / depositsUsd) * 100) : null,
    borrowLimitUsd: borrowLimitUsd > 0 ? round2(borrowLimitUsd) : null,
  };
}

/** Computes non-custodial USDC borrow capacity across eligible wallet collateral balances. */
export function computeBorrowPowerUsd(
  portfolio: PortfolioView,
  reserves: readonly KaminoReserveRate[],
): number | null {
  if (reserves.length === 0) return null;
  const ltvByMint = new Map<string, number>();
  for (const r of reserves) {
    if (r.maxLtvPct !== null && r.maxLtvPct > 0) ltvByMint.set(r.mint, r.maxLtvPct / 100);
  }
  let total = 0;
  for (const h of portfolio.holdings) {
    const ltv = ltvByMint.get(h.mint);
    if (ltv === undefined) continue;
    if (h.valueUsd === null) {
      // Fail closed (Hard Rule 12): an eligible collateral holding with missing price cannot be valued as 0.
      if (h.raw > 0n) return null;
      continue;
    }
    if (!Number.isFinite(h.valueUsd) || h.valueUsd <= 0) continue;
    total += h.valueUsd * ltv;
  }
  return round2(total);
}

async function fetchJsonBounded(
  fetchFn: FetchFn,
  url: string,
  outerSignal: AbortSignal,
): Promise<unknown | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.any([outerSignal, ctrl.signal]),
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createFinancingRoute(deps: FinancingRouteDeps): Route<unknown, unknown, Response> {
  const base = (deps.baseUrl ?? KAMINO_API_BASE).replace(/\/+$/, "");
  const fetchFn = deps.fetchFn;
  const swr = deps.cache?.create<{
    readonly reserves: readonly KaminoReserveRate[];
    readonly observedAt: UnixMs;
  }>("account.kamino.reserves", {
    freshMs: RESERVES_FRESH_MS,
    staleMs: RESERVES_STALE_MS,
    maxEntries: 4,
  });

  const loadReserves = async (
    signal: AbortSignal,
  ): Promise<{ readonly reserves: readonly KaminoReserveRate[]; readonly observedAt: UnixMs }> => {
    if (fetchFn === undefined) return { reserves: [], observedAt: deps.clock.now() };
    const loader = async (s: AbortSignal) => {
      const raw = await fetchJsonBounded(
        fetchFn,
        `${base}/kamino-market/${KAMINO_MAIN_MARKET}/reserves/metrics?env=mainnet-beta`,
        s,
      );
      return { reserves: parseKaminoReserves(raw), observedAt: deps.clock.now() };
    };
    if (swr === undefined) return loader(signal);
    const snap = await swr.get(KAMINO_MAIN_MARKET, loader);
    if (snap.reserves.length === 0) swr.delete(KAMINO_MAIN_MARKET);
    return snap;
  };

  return {
    method: "GET",
    path: FINANCING_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: "no-store",
    deadlineMs: 6_000,
    async handler(ctx) {
      const rawWallet = new URL(ctx.req.url).searchParams.get("wallet")?.trim() ?? "";
      const wallet = rawWallet === "" ? null : parseWalletParam(rawWallet);
      if (rawWallet !== "" && wallet === null) {
        return errorOf("bad_request", { reason: "invalid_wallet" });
      }
      const [reservesSnap, portfolio, obligationsRaw] = await Promise.all([
        loadReserves(ctx.signal),
        wallet !== null && deps.loadPortfolio !== undefined
          ? deps.loadPortfolio(wallet, ctx.signal).catch(() => null)
          : Promise.resolve(null),
        wallet !== null && fetchFn !== undefined
          ? fetchJsonBounded(
              fetchFn,
              `${base}/kamino-market/${KAMINO_MAIN_MARKET}/users/${encodeURIComponent(wallet)}/obligations?env=mainnet-beta`,
              ctx.signal,
            )
          : Promise.resolve(null),
      ]);
      const payload: FinancingResponse = {
        source: "kamino",
        market: KAMINO_MAIN_MARKET,
        observedAt: reservesSnap.observedAt,
        reserves: reservesSnap.reserves,
        wallet,
        estimatedBorrowPowerUsd:
          portfolio !== null ? computeBorrowPowerUsd(portfolio, reservesSnap.reserves) : null,
        kaminoPosition: parseKaminoObligations(obligationsRaw),
      };
      return json(payload, 200, "no-store");
    },
  };
}
