/**
 * CoinGecko Analyst+ `/coins/{id}/supply_breakdown` loader (TTL 15m, memory-only <= 24 h).
 * Returns circulating, non-circulating, outstanding, and total supply plus labeled
 * non-circulating treasury/foundation/vesting wallets when published.
 */
import type { UnixMs } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { createTtlCache, singleFlight } from "../cache";
import type { CgCall } from "../call";
import type { CgPriority, CgResult } from "../types";

export const SUPPLY_BREAKDOWN_TTL_MS = 15 * 60_000;
const COIN_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;

export interface NonCirculatingWallet {
  readonly address: string;
  readonly label: string;
  readonly blockchain: string | null;
  readonly balance: number | null;
  readonly pctOfTotal: number | null;
}

export interface CoinSupplyBreakdownData {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly totalSupply: number | null;
  readonly circulatingSupply: number | null;
  readonly outstandingSupply: number | null;
  readonly nonCirculatingSupply: number | null;
  readonly lastUpdated: string | null;
  readonly wallets: readonly NonCirculatingWallet[];
  readonly observedAt: UnixMs;
}

export type SupplyBreakdownLoader = (
  coinId: string,
  priority?: CgPriority,
) => Promise<CgResult<CoinSupplyBreakdownData>>;

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function str(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseWallet(raw: unknown, totalSupply: number | null): NonCirculatingWallet | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const address = str(rec["address"] ?? rec["wallet_address"]);
  if (address === null) return null;
  const label =
    str(rec["label"] ?? rec["wallet_label"] ?? rec["category"] ?? rec["name"]) ??
    "Non-circulating wallet";
  const blockchain = str(rec["blockchain"] ?? rec["chain"] ?? rec["network"]);
  const balance = num(rec["balance"] ?? rec["amount"]);
  const rawPct = num(rec["percentage"] ?? rec["pct_of_total_supply"]);
  const pctOfTotal =
    rawPct !== null
      ? Math.min(100, rawPct)
      : balance !== null && totalSupply !== null && totalSupply > 0
        ? Math.min(100, (balance / totalSupply) * 100)
        : null;
  return { address, label, blockchain, balance, pctOfTotal };
}

export function parseSupplyBreakdown(
  raw: unknown,
  fallbackId: string,
  observedAt: UnixMs,
): CoinSupplyBreakdownData | null {
  if (typeof raw !== "object" || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const sd =
    typeof rec["supply_data"] === "object" && rec["supply_data"] !== null
      ? (rec["supply_data"] as Record<string, unknown>)
      : null;
  if (sd === null) return null;

  const totalSupply = num(sd["total_supply"]);
  const circulatingSupply = num(sd["circulating_supply"]);
  const outstandingSupply = num(sd["outstanding_supply"]);
  const nonCirculatingSupply = num(sd["non_circulating_supply"]);
  const lastUpdated = str(sd["last_updated"]);

  const rawWallets = Array.isArray(rec["non_circulating_wallets"])
    ? rec["non_circulating_wallets"]
    : [];
  const wallets = rawWallets
    .map((entry) => parseWallet(entry, totalSupply))
    .filter((w): w is NonCirculatingWallet => w !== null)
    .slice(0, 20);

  return {
    id: str(rec["id"]) ?? fallbackId,
    symbol: (str(rec["symbol"]) ?? "").toUpperCase(),
    name: str(rec["name"]) ?? fallbackId,
    totalSupply,
    circulatingSupply,
    outstandingSupply,
    nonCirculatingSupply,
    lastUpdated,
    wallets,
    observedAt,
  };
}

export function createSupplyBreakdownLoader(call: CgCall, clock: Clock): SupplyBreakdownLoader {
  const cache = createTtlCache<CoinSupplyBreakdownData>(clock, 256);
  const flight = singleFlight<CgResult<CoinSupplyBreakdownData>>();

  return async (rawCoinId, priority = "interactive") => {
    const coinId = rawCoinId.trim().toLowerCase();
    if (!COIN_ID_RE.test(coinId)) {
      return { ok: false, reason: "not_found", retryAt: null };
    }
    const cached = cache.get(coinId);
    if (cached !== undefined) return { ok: true, value: cached };

    return flight(coinId, async () => {
      const id = encodeURIComponent(coinId);
      const res = await call(
        {
          host: "coins",
          endpoint: "CG coins/{id}/supply_breakdown",
          path: `/coins/${id}/supply_breakdown`,
          query: {},
        },
        priority,
      );
      if (!res.ok) return { ok: false, reason: res.reason, retryAt: res.retryAt };
      const parsed = parseSupplyBreakdown(res.json, coinId, clock.now());
      if (parsed === null) return { ok: false, reason: "bad_response", retryAt: null };
      cache.set(coinId, parsed, SUPPLY_BREAKDOWN_TTL_MS);
      return { ok: true, value: parsed };
    });
  };
}
