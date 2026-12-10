/**
 * Fail-closed stand-ins for collaborators whose lane has not landed yet (their factory still
 * throws the scaffold's `not_implemented:` marker), so the server boots and serves health
 * while the rest is being built. They never produce data: every read is an `unavailable`
 * error, an empty list or an "unknown" state, and the plan stays unresolved, so /readyz says
 * 503 until the real client is wired. Each use is logged once as `boot.unwired`.
 */
import type { CoinGecko } from "@upb/coingecko/types";
import { ApiError } from "@upb/core/model/errors";
import type { Clock } from "@upb/core/model/runtime";
import type { Rpc } from "@upb/solana/types";
import type { ProviderRegistry } from "@upb/sources/types";
import type { OrderStore, ReportStore } from "../apis";

/** The marker the scaffold's stubs throw (module.ts notImplemented and the factory stubs). */
export const NOT_IMPLEMENTED = "not_implemented:";

export function isNotImplemented(thrown: unknown): boolean {
  return thrown instanceof Error && thrown.message.startsWith(NOT_IMPLEMENTED);
}

const unavailable = (part: string) => new ApiError("unavailable", `${part} not wired`);

function refuse(part: string): () => never {
  return () => {
    throw unavailable(part);
  };
}

function reject(part: string): () => Promise<never> {
  return async () => {
    throw unavailable(part);
  };
}

export function unwiredRpc(): Rpc {
  const no = reject("rpc");
  return {
    getLatestBlockhash: no,
    getBlockHeight: no,
    getMultipleAccounts: no,
    getRecentPrioritizationFees: no,
    getMinimumBalanceForRentExemption: no,
    simulateTransaction: no,
    sendTransaction: no,
    getSignatureStatuses: no,
    getSignaturesForAddress: no,
    getTransactions: no,
    counters: () => ({ calls: 0, rateLimited: 0, errors: 0 }),
  };
}

export function unwiredCoinGecko(clock: Clock): CoinGecko {
  const since = clock.now();
  const failed = async () => ({
    ok: false as const,
    reason: "unreachable" as const,
    retryAt: null,
  });
  return {
    plan: () => ({ state: "unresolved", since }),
    shopPrices: reject("coingecko"),
    tokenPools: failed,
    candles: failed,
    priceFill: reject("coingecko"),
    attribution: () => [],
    counters: () => [],
    start: async () => undefined,
    stop: async () => undefined,
  };
}

export function unwiredProviders(): ProviderRegistry {
  return { list: () => [], get: () => null, rules: () => [] };
}

export function unwiredOrderStore(): OrderStore {
  const no = refuse("order store");
  return {
    put: no,
    get: no,
    findBySignature: no,
    claimSubmit: no,
    update: no,
    inFlight: no,
  };
}

export function unwiredReportStore(): ReportStore {
  const no = refuse("report store");
  return { put: no, get: no, findRecent: no, update: no };
}
