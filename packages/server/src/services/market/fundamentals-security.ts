/**
 * Keyless security loaders for `/api/v1/tokens/:key/fundamentals`:
 * - Immunefi official public bug bounties (`https://immunefi.com/public-api/bounties.json`)
 * - RugCheck SPL security summary (`https://api.rugcheck.xyz/v1/tokens/:mint/report/summary`)
 * Memory-only SWR caches; strict URL & schema validation; fail-closed nulls.
 */
import type { SwrCacheFactory } from "../../module";
import type {
  ImmunefiBountyData,
  ImmunefiRewardTier,
  RugCheckRiskItem,
  RugCheckSummaryData,
} from "./fundamentals-types";

const IMMUNEFI_URL = "https://immunefi.com/public-api/bounties.json";
const RUGCHECK_BASE = "https://api.rugcheck.xyz/v1/tokens";
const FETCH_TIMEOUT_MS = 6_500;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

const IMMUNEFI_ALIASES: Readonly<Record<string, string>> = {
  raydium: "raydium",
  orca: "orca",
  marinade: "marinade",
  msol: "marinade",
  "marinade-staked-sol": "marinade",
  "pyth-network": "pythnetwork",
  pyth: "pythnetwork",
  "jito-governance-token": "jitorestaking",
  jto: "jitorestaking",
  jitosol: "jitorestaking",
  "ondo-finance": "ondofinance",
  ondo: "ondofinance",
  chainlink: "chainlink",
  link: "chainlink",
  layerzero: "layerzero",
  zro: "layerzero",
  "stargate-finance": "stargate",
  hashflow: "hashflow",
  hft: "hashflow",
  "0x": "0x",
  zrx: "0x",
  starknet: "starknet",
  strk: "starknet",
};

function nonNegNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function cleanStr(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length > 0 ? s : null;
}

function normalizeKey(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export async function fetchJsonWithTimeout(
  fetchFn: typeof globalThis.fetch,
  url: string,
  signal?: AbortSignal,
): Promise<unknown | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  const combined = signal !== undefined ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal;
  try {
    const res = await fetchFn(url, {
      headers: { accept: "application/json" },
      signal: combined,
    });
    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseImmunefiEntry(raw: unknown): ImmunefiBountyData | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const slug = cleanStr(rec["slug"])?.toLowerCase() ?? null;
  const project = cleanStr(rec["project"]);
  const maxBountyUsd = nonNegNum(rec["maxBounty"]);
  if (slug === null || !SLUG_RE.test(slug) || project === null || maxBountyUsd === null) {
    return null;
  }
  const rawRewards = Array.isArray(rec["rewards"]) ? rec["rewards"] : [];
  const rewards: ImmunefiRewardTier[] = [];
  for (const item of rawRewards) {
    if (typeof item !== "object" || item === null) continue;
    const r = item as Record<string, unknown>;
    const severity = cleanStr(r["severity"]);
    const maxRewardUsd = nonNegNum(r["maxReward"]);
    const fixedRewardUsd = nonNegNum(r["fixedReward"]);
    if (severity === null || (maxRewardUsd === null && fixedRewardUsd === null)) continue;
    rewards.push({ severity, assetType: cleanStr(r["assetType"]), maxRewardUsd, fixedRewardUsd });
  }
  const ecosystem = Array.isArray(rec["ecosystem"])
    ? rec["ecosystem"].filter((e): e is string => typeof e === "string" && e.trim().length > 0)
    : [];
  const assetsCount = Array.isArray(rec["assets"]) ? rec["assets"].length : 0;
  return {
    project,
    slug,
    url: `https://immunefi.com/bug-bounty/${slug}/`,
    maxBountyUsd,
    rewards: rewards.slice(0, 8),
    ecosystem,
    isPaused: rec["isPaused"] === true,
    kyc: rec["kyc"] === true,
    assetsCount,
    updatedDate: cleanStr(rec["updatedDate"]),
  };
}

export interface SecurityFundamentalsLoaders {
  loadImmunefi(
    keys: readonly (string | null | undefined)[],
    signal?: AbortSignal,
  ): Promise<ImmunefiBountyData | null>;
  loadRugCheck(mint: string, signal?: AbortSignal): Promise<RugCheckSummaryData | null>;
}

export function createSecurityFundamentalsLoaders(
  cache: SwrCacheFactory,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): SecurityFundamentalsLoaders {
  const immunefiCache = cache.create<readonly ImmunefiBountyData[]>("fundamentals.immunefi", {
    freshMs: 60 * 60_000,
    staleMs: 6 * 60 * 60_000,
    maxEntries: 1,
  });
  const rugcheckCache = cache.create<RugCheckSummaryData | null>("fundamentals.rugcheck", {
    freshMs: 15 * 60_000,
    staleMs: 60 * 60_000,
    maxEntries: 256,
  });

  async function loadImmunefi(
    keys: readonly (string | null | undefined)[],
    signal?: AbortSignal,
  ): Promise<ImmunefiBountyData | null> {
    const cleanKeys = keys.filter((k): k is string => typeof k === "string" && k.trim().length > 0);
    if (cleanKeys.length === 0) return null;
    const list = await immunefiCache.get("all", async () => {
      const body = await fetchJsonWithTimeout(fetchFn, IMMUNEFI_URL, signal);
      if (!Array.isArray(body)) return [];
      return body.map(parseImmunefiEntry).filter((e): e is ImmunefiBountyData => e !== null);
    });
    if (list.length === 0) {
      immunefiCache.delete("all");
      return null;
    }

    const bySlug = new Map(list.map((b) => [b.slug, b]));
    const byNorm = new Map<string, ImmunefiBountyData>();
    for (const b of list) {
      byNorm.set(normalizeKey(b.slug), b);
      byNorm.set(normalizeKey(b.project), b);
    }
    for (const key of cleanKeys) {
      const low = key.trim().toLowerCase();
      const alias = IMMUNEFI_ALIASES[low];
      if (alias !== undefined) {
        const hit = bySlug.get(alias) ?? byNorm.get(normalizeKey(alias));
        if (hit !== undefined) return hit;
      }
      const direct = bySlug.get(low) ?? byNorm.get(normalizeKey(low));
      if (direct !== undefined) return direct;
    }
    return null;
  }

  async function loadRugCheck(
    mint: string,
    signal?: AbortSignal,
  ): Promise<RugCheckSummaryData | null> {
    const res = await rugcheckCache.get(mint, async () => {
      const body = await fetchJsonWithTimeout(
        fetchFn,
        `${RUGCHECK_BASE}/${encodeURIComponent(mint)}/report/summary`,
        signal,
      );
      if (typeof body !== "object" || body === null) return null;
      const rec = body as Record<string, unknown>;
      const score = nonNegNum(rec["score"]);
      const scoreNormalised = nonNegNum(rec["score_normalised"]);
      const lpLockedPct = nonNegNum(rec["lpLockedPct"]);
      const rawRisks = Array.isArray(rec["risks"]) ? rec["risks"] : [];
      const risks: RugCheckRiskItem[] = [];
      for (const item of rawRisks) {
        if (typeof item !== "object" || item === null) continue;
        const r = item as Record<string, unknown>;
        const name = cleanStr(r["name"]);
        if (name === null) continue;
        const rawLevel = cleanStr(r["level"])?.toLowerCase();
        const level: RugCheckRiskItem["level"] =
          rawLevel === "danger" || rawLevel === "error"
            ? "danger"
            : rawLevel === "warn" || rawLevel === "warning"
              ? "warn"
              : "info";
        risks.push({
          name,
          description: cleanStr(r["description"]),
          level,
          score: nonNegNum(r["score"]) ?? 0,
        });
      }
      if (score === null && scoreNormalised === null && risks.length === 0) return null;
      return { score, scoreNormalised, lpLockedPct, risks: risks.slice(0, 8) };
    });
    if (res === null) rugcheckCache.delete(mint);
    return res;
  }

  return { loadImmunefi, loadRugCheck };
}
