/**
 * Pure query schemas and cache key helpers for CoinGecko Discovery routes.
 */
import {
  COINS_MEGAFILTER_ORDERS,
  type CoinsMegafilterOrder,
  type CoinsMegafilterParams,
} from "@upb/coingecko/endpoints/coins-megafilter";
import { isAddress, type Mint, mint as toMint } from "@upb/core/model/amount";
import type { Schema } from "../../http/types";
import type { VerifiedMintsFilter } from "./discovery-types";

const CATEGORY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ONCHAIN_CAT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const ORDER_SET: ReadonlySet<string> = new Set(COINS_MEGAFILTER_ORDERS);

const VERIFIED_KEYS: ReadonlySet<string> = new Set(["q", "mints", "limit"]);
const POOL_SEARCH_KEYS: ReadonlySet<string> = new Set(["q"]);
const COINS_KEYS: ReadonlySet<string> = new Set([
  "category",
  "mcapMin",
  "mcapMax",
  "fdvMin",
  "fdvMax",
  "volMin",
  "change24hMin",
  "order",
  "page",
  "perPage",
]);
const ONCHAIN_CAT_KEYS: ReadonlySet<string> = new Set(["categoryId", "network"]);

export type ParsedVerifiedMintsQuery = VerifiedMintsFilter;

export interface ParsedPoolSearchQuery {
  readonly q: string;
}

export interface ParsedCoinsScreenerQuery {
  readonly params: CoinsMegafilterParams;
  readonly order: CoinsMegafilterOrder;
  readonly page: number;
}

export interface ParsedOnchainCategoriesQuery {
  readonly categoryId: string | null;
  readonly network: "all" | "solana";
}

function checkObj(
  input: unknown,
  allowed: ReadonlySet<string>,
): { ok: true; r: Record<string, unknown> } | { ok: false; issue: string } {
  if (typeof input !== "object" || input === null) {
    return { ok: false, issue: "query must be an object" };
  }
  const r = input as Record<string, unknown>;
  for (const k of Object.keys(r)) {
    if (!allowed.has(k)) return { ok: false, issue: `unknown query parameter: ${k}` };
  }
  return { ok: true, r };
}

function parseNum(
  raw: unknown,
  name: string,
  min: number,
  max: number,
  re: RegExp,
): number | undefined | string {
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string" || !re.test(raw.trim())) return `${name} is invalid`;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < min || n > max) return `${name} out of range`;
  return n;
}

const NON_NEG_RE = /^\d+(\.\d+)?$/;
const SIGNED_RE = /^-?\d+(\.\d+)?$/;
const INT_RE = /^\d+$/;

export const verifiedMintsQuerySchema: Schema<ParsedVerifiedMintsQuery> = {
  parse(input) {
    const chk = checkObj(input, VERIFIED_KEYS);
    if (!chk.ok) return { ok: false, issues: [chk.issue] };
    const { r } = chk;

    let q: string | undefined;
    if (r["q"] !== undefined && r["q"] !== "") {
      if (typeof r["q"] !== "string" || r["q"].trim().length > 100) {
        return { ok: false, issues: ["q must be at most 100 characters"] };
      }
      q = r["q"].trim();
    }

    let mints: Mint[] | undefined;
    if (r["mints"] !== undefined && r["mints"] !== "") {
      if (typeof r["mints"] !== "string") {
        return { ok: false, issues: ["mints must be a comma-separated list"] };
      }
      const parts = r["mints"]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 50) return { ok: false, issues: ["mints accepts at most 50 addresses"] };
      const valid: Mint[] = [];
      for (const p of parts) {
        if (!isAddress(p)) return { ok: false, issues: [`invalid Solana mint: ${p}`] };
        valid.push(toMint(p));
      }
      if (valid.length > 0) mints = valid;
    }

    const limitRaw = parseNum(r["limit"], "limit", 1, 5_000, INT_RE);
    if (typeof limitRaw === "string") return { ok: false, issues: [limitRaw] };
    return {
      ok: true,
      value: {
        ...(q === undefined ? {} : { q }),
        ...(mints === undefined ? {} : { mints }),
        limit: limitRaw ?? 500,
      },
    };
  },
};

export const poolSearchQuerySchema: Schema<ParsedPoolSearchQuery> = {
  parse(input) {
    const chk = checkObj(input, POOL_SEARCH_KEYS);
    if (!chk.ok) return { ok: false, issues: [chk.issue] };
    const raw = chk.r["q"];
    if (typeof raw !== "string") return { ok: false, issues: ["q is required (2..100 chars)"] };
    const clean = raw.trim();
    if (clean.length < 2 || clean.length > 100) {
      return { ok: false, issues: ["q must be between 2 and 100 characters"] };
    }
    return { ok: true, value: { q: clean } };
  },
};

export const coinsScreenerQuerySchema: Schema<ParsedCoinsScreenerQuery> = {
  parse(input) {
    const chk = checkObj(input, COINS_KEYS);
    if (!chk.ok) return { ok: false, issues: [chk.issue] };
    const { r } = chk;

    let category: string | undefined;
    if (r["category"] !== undefined && r["category"] !== "") {
      if (typeof r["category"] !== "string") return { ok: false, issues: ["invalid category"] };
      const slug = r["category"].trim().toLowerCase();
      if (!CATEGORY_SLUG_RE.test(slug)) return { ok: false, issues: ["invalid category slug"] };
      category = slug;
    }

    const mcapMin = parseNum(r["mcapMin"], "mcapMin", 0, 1e14, NON_NEG_RE);
    const mcapMax = parseNum(r["mcapMax"], "mcapMax", 0, 1e14, NON_NEG_RE);
    const fdvMin = parseNum(r["fdvMin"], "fdvMin", 0, 1e14, NON_NEG_RE);
    const fdvMax = parseNum(r["fdvMax"], "fdvMax", 0, 1e14, NON_NEG_RE);
    const volMin = parseNum(r["volMin"], "volMin", 0, 1e13, NON_NEG_RE);
    const change24hMin = parseNum(r["change24hMin"], "change24hMin", -100, 100_000, SIGNED_RE);
    const pageRaw = parseNum(r["page"], "page", 1, 10, INT_RE);
    const perPageRaw = parseNum(r["perPage"], "perPage", 1, 100, INT_RE);

    for (const v of [mcapMin, mcapMax, fdvMin, fdvMax, volMin, change24hMin, pageRaw, perPageRaw]) {
      if (typeof v === "string") return { ok: false, issues: [v] };
    }
    if (typeof mcapMin === "number" && typeof mcapMax === "number" && mcapMin > mcapMax) {
      return { ok: false, issues: ["mcapMin cannot exceed mcapMax"] };
    }
    if (typeof fdvMin === "number" && typeof fdvMax === "number" && fdvMin > fdvMax) {
      return { ok: false, issues: ["fdvMin cannot exceed fdvMax"] };
    }

    let order: CoinsMegafilterOrder = "market_cap_desc";
    if (r["order"] !== undefined && r["order"] !== "") {
      if (typeof r["order"] !== "string" || !ORDER_SET.has(r["order"])) {
        return { ok: false, issues: ["invalid order parameter"] };
      }
      order = r["order"] as CoinsMegafilterOrder;
    }

    const page = (pageRaw as number | undefined) ?? 1;
    const perPage = (perPageRaw as number | undefined) ?? 50;
    const params: CoinsMegafilterParams = {
      ...(category === undefined ? {} : { category }),
      ...(mcapMin === undefined ? {} : { marketCapUsdMin: mcapMin as number }),
      ...(mcapMax === undefined ? {} : { marketCapUsdMax: mcapMax as number }),
      ...(fdvMin === undefined ? {} : { fdvUsdMin: fdvMin as number }),
      ...(fdvMax === undefined ? {} : { fdvUsdMax: fdvMax as number }),
      ...(volMin === undefined ? {} : { volume24hUsdMin: volMin as number }),
      ...(change24hMin === undefined ? {} : { priceChange24hMin: change24hMin as number }),
      order,
      page,
      perPage,
    };
    return { ok: true, value: { params, order, page } };
  },
};

export const onchainCategoriesQuerySchema: Schema<ParsedOnchainCategoriesQuery> = {
  parse(input) {
    const chk = checkObj(input, ONCHAIN_CAT_KEYS);
    if (!chk.ok) return { ok: false, issues: [chk.issue] };
    const { r } = chk;

    let categoryId: string | null = null;
    if (r["categoryId"] !== undefined && r["categoryId"] !== "") {
      if (typeof r["categoryId"] !== "string") return { ok: false, issues: ["invalid categoryId"] };
      const clean = r["categoryId"].trim().toLowerCase();
      if (!ONCHAIN_CAT_ID_RE.test(clean)) return { ok: false, issues: ["invalid categoryId"] };
      categoryId = clean;
    }

    let network: "all" | "solana" = "all";
    if (r["network"] !== undefined && r["network"] !== "") {
      if (r["network"] !== "all" && r["network"] !== "solana") {
        return { ok: false, issues: ["network must be all or solana"] };
      }
      network = r["network"];
    }
    return { ok: true, value: { categoryId, network } };
  },
};

export function coinsScreenerCacheKey(q: ParsedCoinsScreenerQuery): string {
  const p = q.params;
  return [
    `cat=${p.category ?? ""}`,
    `mc=${p.marketCapUsdMin ?? ""}-${p.marketCapUsdMax ?? ""}`,
    `fdv=${p.fdvUsdMin ?? ""}-${p.fdvUsdMax ?? ""}`,
    `v=${p.volume24hUsdMin ?? ""}`,
    `c24=${p.priceChange24hMin ?? ""}`,
    `o=${q.order}`,
    `p=${q.page}`,
    `pp=${p.perPage ?? 50}`,
  ].join("|");
}
