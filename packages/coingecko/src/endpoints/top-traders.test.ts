import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  createTopTradersLoader,
  parseTopTraders,
  TOP_TRADERS_TTL_MS,
  topTradersRequest,
} from "./top-traders";

const NOW = unixMs(1_797_000_000_000);
const JUP_MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const WALLET_A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

describe("coingecko solana top_traders endpoint", () => {
  it("builds request and parses trader PnL, average prices, and safe https explorer links", () => {
    expect(topTradersRequest(JUP_MINT)).toEqual({
      host: "onchain",
      path: `/networks/solana/tokens/${JUP_MINT}/top_traders`,
      query: {},
      endpoint: "CG solana/token/top_traders",
    });

    const parsed = parseTopTraders(
      JUP_MINT,
      {
        data: {
          attributes: {
            traders: [
              {
                address: WALLET_A,
                label: "Smart Whale",
                realized_pnl_usd: "42500.5",
                unrealized_pnl_usd: "-1200.25",
                average_buy_price_usd: "0.85",
                average_sell_price_usd: "1.12",
                total_buy_usd: "150000",
                total_sell_usd: "192500.5",
                total_buy_count: 14,
                total_sell_count: 9,
                explorer_url: `https://solscan.io/account/${WALLET_A}`,
              },
              {
                address: "not-a-solana-address",
                realized_pnl_usd: "999",
              },
            ],
          },
        },
      },
      NOW,
    );

    expect(parsed).toEqual({
      mint: JUP_MINT,
      observedAt: NOW,
      traders: [
        {
          address: WALLET_A,
          label: "Smart Whale",
          realizedPnlUsd: 42500.5,
          unrealizedPnlUsd: -1200.25,
          avgBuyPriceUsd: 0.85,
          avgSellPriceUsd: 1.12,
          totalBuyUsd: 150000,
          totalSellUsd: 192500.5,
          totalBuyCount: 14,
          totalSellCount: 9,
          explorerUrl: `https://solscan.io/account/${WALLET_A}`,
        },
      ],
    });
    expect(parseTopTraders(JUP_MINT, {}, NOW)).toBeNull();
  });

  it("caches for 15m, deduplicates concurrent calls, and never caches failures", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let fail = true;
    const call: CgCall = async (): Promise<CgCallResult> => {
      calls += 1;
      if (fail) return { ok: false, reason: "unreachable", retryAt: null, errorCode: null };
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: { attributes: { traders: [{ address: WALLET_A, realized_pnl_usd: "500" }] } },
        },
      };
    };

    const loader = createTopTradersLoader(call, clock);
    expect((await loader.load(JUP_MINT)).ok).toBe(false);
    expect(calls).toBe(1);

    fail = false;
    const [a, b] = await Promise.all([loader.load(JUP_MINT), loader.load(JUP_MINT)]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(TOP_TRADERS_TTL_MS - 1_000);
    expect((await loader.load(JUP_MINT)).ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(2_000);
    expect((await loader.load(JUP_MINT)).ok).toBe(true);
    expect(calls).toBe(3);
  });
});
