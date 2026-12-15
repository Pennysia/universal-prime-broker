/**
 * Solana Wallet Intelligence API (`GET /api/v1/wallets/:addr/intel`, `access: "public"`).
 * Validates Solana base58 address, queries CoinGecko Analyst+ `solanaWalletPnl`,
 * `solanaWalletBalances`, and `solanaWalletTransfers` in parallel with memory-only 2m SWR
 * caching and fail-closed partial error reasons. Never persists CoinGecko data to disk.
 */
import type { CoinGeckoExtras } from "@upb/coingecko/extras";
import type { CgFailure, CgResult } from "@upb/coingecko/types";
import { isAddress, type TokenInfo, wallet as toWallet, type Wallet } from "@upb/core/model/amount";
import type { Clock } from "@upb/core/model/runtime";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import { errorOf, json } from "../../http/respond";
import type { Route } from "../../http/types";
import type { SwrCacheFactory } from "../../module";
import {
  ANALYST_TIER_REQUIRED_REASON,
  computeWalletIntelSummary,
  mapWalletBalancesWire,
  mapWalletTokenStatsWire,
  mapWalletTransfersWire,
  WALLET_INTEL_ROUTE_PATH,
  type WalletIntelResponse,
} from "./wallet-intel-types";

export type { WalletIntelResponse } from "./wallet-intel-types";

const WALLET_INTEL_FRESH_MS = 2 * 60_000;
const WALLET_INTEL_STALE_MS = 10 * 60_000;
const WALLET_INTEL_MAX_ENTRIES = 128;

export interface WalletIntelRouteDeps {
  readonly coingecko?: Partial<
    Pick<CoinGeckoExtras, "solanaWalletPnl" | "solanaWalletBalances" | "solanaWalletTransfers">
  >;
  readonly cache?: SwrCacheFactory;
  readonly clock: Clock;
  readonly tokens?: readonly TokenInfo[];
}

function mapFailureReason(reason: CgFailure): string {
  return reason === "plan_error" ? ANALYST_TIER_REQUIRED_REASON : reason;
}

async function runLoader<T>(
  loader: ((addr: Wallet, p?: "interactive" | "report") => Promise<CgResult<T>>) | undefined,
  addr: Wallet,
): Promise<{
  readonly value: T | null;
  readonly error: string | null;
  readonly tierRequired: boolean;
}> {
  if (loader === undefined) {
    return { value: null, error: ANALYST_TIER_REQUIRED_REASON, tierRequired: true };
  }
  let res: CgResult<T>;
  try {
    res = await loader(addr, "interactive");
  } catch {
    return { value: null, error: "unreachable", tierRequired: false };
  }
  if (!res.ok) {
    return {
      value: null,
      error: mapFailureReason(res.reason),
      tierRequired: res.reason === "plan_error",
    };
  }
  return { value: res.value, error: null, tierRequired: false };
}

/** Creates the public `GET /api/v1/wallets/:addr/intel` route with 2m memory-only SWR cache. */
export function createWalletIntelRoute(
  deps: WalletIntelRouteDeps,
): Route<unknown, unknown, Response> {
  const tokens = deps.tokens ?? REVIEWED_TOKENS;
  const reviewedByMint = new Map<string, TokenInfo>();
  for (const t of tokens) reviewedByMint.set(t.mint, t);

  const swr = deps.cache?.create<WalletIntelResponse>("account.wallet_intel", {
    freshMs: WALLET_INTEL_FRESH_MS,
    staleMs: WALLET_INTEL_STALE_MS,
    maxEntries: WALLET_INTEL_MAX_ENTRIES,
  });

  async function compute(addr: Wallet): Promise<{
    readonly body: WalletIntelResponse;
    readonly cacheable: boolean;
  }> {
    const [pnlRes, balRes, txRes] = await Promise.all([
      runLoader(deps.coingecko?.solanaWalletPnl, addr),
      runLoader(deps.coingecko?.solanaWalletBalances, addr),
      runLoader(deps.coingecko?.solanaWalletTransfers, addr),
    ]);

    const anyOk = pnlRes.value !== null || balRes.value !== null || txRes.value !== null;
    const tierRequired = pnlRes.tierRequired || balRes.tierRequired || txRes.tierRequired;

    const body: WalletIntelResponse = {
      wallet: addr,
      observedAt: deps.clock.now(),
      tierRequired,
      summary: computeWalletIntelSummary(pnlRes.value, balRes.value),
      tokenStats: mapWalletTokenStatsWire(pnlRes.value, reviewedByMint),
      balances: mapWalletBalancesWire(balRes.value, reviewedByMint),
      transfers: mapWalletTransfersWire(txRes.value, reviewedByMint),
      nextTransferCursor: txRes.value?.nextCursor ?? null,
      errors: {
        pnl: pnlRes.error,
        balances: balRes.error,
        transfers: txRes.error,
      },
    };
    return { body, cacheable: anyOk };
  }

  return {
    method: "GET",
    path: WALLET_INTEL_ROUTE_PATH,
    access: "public",
    limit: { perClient: { perMinute: 60, burst: 20 } },
    cache: { maxAgeS: 60, swrS: 120 },
    deadlineMs: 10_000,
    async handler(ctx) {
      const rawAddr = ctx.params["addr"]?.trim() ?? "";
      if (!isAddress(rawAddr)) {
        return errorOf("bad_request", { reason: "invalid_wallet" });
      }
      const addr = toWallet(rawAddr);

      if (swr === undefined) {
        const { body, cacheable } = await compute(addr);
        return json(body, 200, cacheable ? { maxAgeS: 60, swrS: 120 } : "no-store");
      }

      let failedAll: WalletIntelResponse | null = null;
      try {
        const body = await swr.get(addr, async () => {
          const result = await compute(addr);
          if (!result.cacheable) {
            failedAll = result.body;
            throw new Error("wallet_intel_unavailable");
          }
          return result.body;
        });
        return json(body, 200, { maxAgeS: 60, swrS: 120 });
      } catch {
        if (failedAll !== null) return json(failedAll, 200, "no-store");
        const fallback = await compute(addr);
        return json(fallback.body, 200, "no-store");
      }
    },
  };
}
