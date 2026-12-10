/**
 * A constructed report scenario for the job, pending and module tests (imported only from
 * *.test.ts): a wallet with three swaps (SOL → USDC, USDC → SOL, SOL → a transfer-fee mint),
 * a fake JSON-RPC answering them, and a constructed CoinGecko with one SOL/USDC pool. The
 * caller passes the testkit's doubles.
 */
import { PLAN_PROFILES } from "@upb/coingecko/plan";
import type { CandleQuery, CgFailure } from "@upb/coingecko/types";
import { type UnixMs, unixMs, wallet } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import { DAY_MS, REPORT_LIMITS } from "./request";
import {
  mintAccount,
  mintOf,
  POOL,
  rawSwapTx,
  SOL,
  signatureOf,
  signatureRow,
  TOKEN_2022_PROGRAM,
  USDC,
  WALLET,
} from "./testing";
import { type FakeCgOptions, fakeCoinGecko, midKey, pool } from "./testing-cg";
import type { JobSpec } from "./view";

export const NOON = Date.UTC(2026, 11, 10, 12, 0, 0);
export const FEE_MINT = mintOf(32);

export interface ScenarioSwap {
  n: number;
  at: number;
  sell: { mint: typeof SOL; raw: bigint };
  buy: { mint: typeof SOL; raw: bigint };
}

/** Newest first, as the chain lists them. */
export const SWAPS: readonly ScenarioSwap[] = [
  {
    n: 1,
    at: NOON + 50_000,
    sell: { mint: SOL, raw: 10n ** 9n },
    buy: { mint: USDC, raw: 150n * 10n ** 6n },
  },
  {
    n: 2,
    at: NOON + 20_000,
    sell: { mint: USDC, raw: 150n * 10n ** 6n },
    buy: { mint: SOL, raw: 10n ** 9n },
  },
  {
    n: 3,
    at: NOON + 10_000,
    sell: { mint: SOL, raw: 10n ** 8n },
    buy: { mint: FEE_MINT, raw: 5n },
  },
];

/** JSON-RPC handlers for the wallet's history and its mints (for `fakeRpc`). */
export function scenarioRpc(swaps: readonly ScenarioSwap[] = SWAPS) {
  const rows = swaps.map((s) => signatureRow(signatureOf(s.n), Math.floor(s.at / 1000)));
  const accounts: Record<string, unknown> = {
    [USDC]: mintAccount(6),
    [FEE_MINT]: mintAccount(6, TOKEN_2022_PROGRAM, [1]),
  };
  return {
    getSignaturesForAddress: ([, config]: unknown[]) => {
      const { limit, before } = config as { limit: number; before?: string };
      const start = before === undefined ? 0 : rows.findIndex((r) => r.signature === before) + 1;
      return rows.slice(start, start + limit);
    },
    getTransaction: ([s]: unknown[]) => {
      const swap = swaps.find((x) => signatureOf(x.n) === s);
      if (swap === undefined) return null;
      return rawSwapTx({
        signature: signatureOf(swap.n),
        blockTimeS: Math.floor(swap.at / 1000),
        sell: swap.sell,
        buy: swap.buy,
      });
    },
    getMultipleAccounts: ([keys]: unknown[]) => ({
      context: { slot: 1 },
      value: (keys as string[]).map((k) => accounts[k] ?? null),
    }),
  };
}

export type CandleFailure = (
  q: CandleQuery,
) => { reason: CgFailure; retryAt: UnixMs | null } | null;

/** One SOL/USDC pool at 151 USDC per SOL, USDC at $1. */
export function scenarioCoinGecko(
  clock: FakeCgOptions["clock"],
  failCandles?: CandleFailure,
  plan: FakeCgOptions["plan"] = "keyless",
) {
  const pools = [pool(POOL, SOL, USDC)];
  return fakeCoinGecko({
    clock,
    plan,
    pools: { [SOL]: pools, [USDC]: pools },
    mids: {
      [midKey(POOL, "token", SOL)]: 151,
      [midKey(POOL, "usd", USDC)]: 1,
      [midKey(POOL, "token", USDC)]: 1 / 151,
      [midKey(POOL, "usd", SOL)]: 151,
    },
    ...(failCandles === undefined ? {} : { failCandles }),
  });
}

export function scenarioSpec(now: number, reportId = "report-scenario-0001"): JobSpec {
  const limits = REPORT_LIMITS.keyless;
  return {
    reportId,
    wallet: wallet(WALLET),
    profile: PLAN_PROFILES.keyless,
    limits,
    window: { from: unixMs(now - limits.days * DAY_MS), to: unixMs(now) },
    estimateCalls: 40,
  };
}

export type { FetchFn };
