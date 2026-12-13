/**
 * CoinGecko Onchain Solana Token Info & GT Score loader:
 * - `/onchain/networks/solana/tokens/{mint}/info` (TTL 10m)
 * Returns GeckoTerminal GT Score + 5 pillar breakdown, mint/freeze authority flags,
 * holder distribution bands, and verified links. Memory-only cache (<= 24 h), fail closed.
 */
import { isAddress, type Mint, type UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall, CgCallRequest } from "../call";
import type { CgPriority, CgResult } from "../types";
import { sanitizeDescription } from "./coin-profile";

export const TOKEN_INFO_TTL_MS = 10 * 60_000;
export const TOKEN_INFO_MAX_ENTRIES = 256;
const HANDLE_RE = /^[A-Za-z0-9_.-]{1,48}$/;

export interface GtScoreDetails {
  readonly pool: number | null;
  readonly transaction: number | null;
  readonly creation: number | null;
  readonly info: number | null;
  readonly holders: number | null;
}

export interface HolderDistribution {
  readonly top10Pct: number | null;
  readonly next10Pct: number | null;
  readonly next20Pct: number | null;
  readonly restPct: number | null;
}

export type AuthorityFlag = "yes" | "no" | null;
export type HoneypotFlag = "yes" | "no" | "unknown" | null;

export interface SolanaOnchainTokenInfo {
  readonly mint: Mint;
  readonly name: string | null;
  readonly symbol: string | null;
  readonly decimals: number | null;
  readonly coingeckoCoinId: string | null;
  readonly gtScore: number | null;
  readonly gtScoreDetails: GtScoreDetails | null;
  readonly mintAuthority: AuthorityFlag;
  readonly freezeAuthority: AuthorityFlag;
  readonly isHoneypot: HoneypotFlag;
  readonly holdersCount: number | null;
  readonly holderDistribution: HolderDistribution | null;
  readonly imageUrl: string | null;
  readonly websites: readonly string[];
  readonly twitterHandle: string | null;
  readonly telegramHandle: string | null;
  readonly discordUrl: string | null;
  readonly description: string | null;
  readonly observedAt: UnixMs;
}

export interface SolanaTokenInfoLoader {
  load(mint: Mint, priority?: CgPriority): Promise<CgResult<SolanaOnchainTokenInfo>>;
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

const pct = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : null;
};

const nonNegInt = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n >= 0 ? Math.floor(n) : null;
};

function parseAuthority(v: unknown): AuthorityFlag {
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = str(v)?.toLowerCase();
  if (s === "yes" || s === "true" || s === "active") return "yes";
  if (s === "no" || s === "false" || s === "revoked" || s === "none") return "no";
  return null;
}

function parseHoneypot(v: unknown): HoneypotFlag {
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = str(v)?.toLowerCase();
  if (s === "yes" || s === "true") return "yes";
  if (s === "no" || s === "false") return "no";
  if (s === "unknown") return "unknown";
  return null;
}

function parseDecimals(v: unknown): number | null {
  const n = num(v);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 18 ? n : null;
}

function safeHttps(v: unknown): string | null {
  const raw = str(v);
  if (raw === null || !raw.startsWith("https://")) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function parseHandle(v: unknown): string | null {
  const raw = str(v)?.replace(/^@/, "") ?? null;
  return raw !== null && HANDLE_RE.test(raw) ? raw : null;
}

function parseGtDetails(v: unknown): GtScoreDetails | null {
  const d = rec(v);
  if (d === null) return null;
  const parsed: GtScoreDetails = {
    pool: pct(d["pool"]),
    transaction: pct(d["transaction"]),
    creation: pct(d["creation"]),
    info: pct(d["info"]),
    holders: pct(d["holders"]),
  };
  const anyPresent = Object.values(parsed).some((x) => x !== null);
  return anyPresent ? parsed : null;
}

function parseDistribution(v: unknown): HolderDistribution | null {
  const d = rec(v);
  if (d === null) return null;
  const parsed: HolderDistribution = {
    top10Pct: pct(d["top_10"]),
    next10Pct: pct(d["11_20"] ?? d["11_30"]),
    next20Pct: pct(d["21_40"] ?? d["31_50"]),
    restPct: pct(d["rest"]),
  };
  return Object.values(parsed).some((x) => x !== null) ? parsed : null;
}

export function solanaTokenInfoRequest(mint: Mint): CgCallRequest {
  return {
    host: "onchain",
    path: `/networks/solana/tokens/${mint}/info`,
    query: {},
    endpoint: "CG solana/token/info",
  };
}

/** Parses `/onchain/networks/solana/tokens/{mint}/info` JSON:API response; null if malformed. */
export function parseSolanaTokenInfo(
  mint: Mint,
  json: unknown,
  observedAt: UnixMs,
): SolanaOnchainTokenInfo | null {
  const attrs = rec(rec(rec(json)?.["data"])?.["attributes"]);
  if (attrs === null) return null;

  const holders = rec(attrs["holders"]);
  const rawWebsites = Array.isArray(attrs["websites"]) ? attrs["websites"] : [];
  const websites: string[] = [];
  for (const w of rawWebsites) {
    const href = safeHttps(w);
    if (href !== null && !websites.includes(href)) websites.push(href);
    if (websites.length >= 3) break;
  }

  return {
    mint,
    name: str(attrs["name"]),
    symbol: str(attrs["symbol"])?.toUpperCase() ?? null,
    decimals: parseDecimals(attrs["decimals"]),
    coingeckoCoinId: str(attrs["coingecko_coin_id"]),
    gtScore: pct(attrs["gt_score"]),
    gtScoreDetails: parseGtDetails(attrs["gt_score_details"]),
    mintAuthority: parseAuthority(attrs["mint_authority"]),
    freezeAuthority: parseAuthority(attrs["freeze_authority"]),
    isHoneypot: parseHoneypot(attrs["is_honeypot"]),
    holdersCount: nonNegInt(holders?.["count"]),
    holderDistribution: parseDistribution(holders?.["distribution_percentage"]),
    imageUrl: safeHttps(attrs["image_url"]),
    websites,
    twitterHandle: parseHandle(attrs["twitter_handle"]),
    telegramHandle: parseHandle(attrs["telegram_handle"]),
    discordUrl: safeHttps(attrs["discord_url"]),
    description: sanitizeDescription(attrs["description"]),
    observedAt,
  };
}

export function createSolanaTokenInfoLoader(call: CgCall, clock: Clock): SolanaTokenInfoLoader {
  const cache = createTtlCache<SolanaOnchainTokenInfo>(clock, TOKEN_INFO_MAX_ENTRIES);
  const flight = singleFlight<CgResult<SolanaOnchainTokenInfo>>();

  return {
    load(mint, priority = "interactive") {
      if (!isAddress(mint)) {
        return Promise.resolve({ ok: false, reason: "bad_response", retryAt: null });
      }
      const hit = cache.get(mint);
      if (hit !== undefined) return Promise.resolve({ ok: true, value: hit });
      return flight(mint, async () => {
        const res = await call(solanaTokenInfoRequest(mint), priority);
        if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
        const parsed = parseSolanaTokenInfo(mint, res.json, clock.now());
        if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
        cache.set(mint, parsed, TOKEN_INFO_TTL_MS);
        return { ok: true, value: parsed };
      });
    },
  };
}
