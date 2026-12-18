import { raw, wallet as toWallet, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import {
  computeBorrowPowerUsd,
  createFinancingRoute,
  parseKaminoObligations,
  parseKaminoReserves,
} from "./kamino-financing";
import type { PortfolioView } from "./portfolio";

describe("kamino-financing", () => {
  it("deduplicates duplicate reserves by highest totalSupplyUsd and computes borrow power", () => {
    const reserves = parseKaminoReserves([
      {
        liquidityToken: "USDC",
        liquidityTokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        maxLtv: "0.8",
        supplyApy: "0",
        borrowApy: "0.11",
        totalSupplyUsd: "0.10",
        totalBorrowUsd: "0",
      },
      {
        liquidityToken: "USDC",
        liquidityTokenMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        maxLtv: "0.8",
        supplyApy: "0.0982",
        borrowApy: "0.1203",
        totalSupplyUsd: "74112854.10",
        totalBorrowUsd: "71049926.07",
      },
      {
        liquidityToken: "SOL",
        liquidityTokenMint: "So11111111111111111111111111111111111111112",
        maxLtv: "0.74",
        supplyApy: "0.0339",
        borrowApy: "0.0464",
        totalSupplyUsd: "146030685.73",
        totalBorrowUsd: "126117696.23",
      },
    ]);
    expect(reserves).toHaveLength(2);
    expect(reserves[0]?.symbol).toBe("USDC");
    expect(reserves[0]?.supplyApyPct).toBe(9.82);
    expect(reserves[0]?.totalSupplyUsd).toBe(74112854.1);

    const portfolio: PortfolioView = {
      wallet: toWallet("11111111111111111111111111111112"),
      fetchedAt: unixMs(1_700_000_000_000),
      totalUsd: 1000,
      unpricedCount: 0,
      holdings: [
        {
          mint: "So11111111111111111111111111111111111111112" as never,
          symbol: "SOL",
          name: "Solana",
          decimals: 9,
          raw: raw(10_000_000_000n),
          priceUsd: 100,
          valueUsd: 1000,
          change24hPct: null,
          native: true,
          priceObservedAt: unixMs(1_700_000_000_000),
          priceAgeMs: 0,
          priceSource: "coingecko",
          priceReason: null,
        },
      ],
      recentOrders: [],
    };
    expect(computeBorrowPowerUsd(portfolio, reserves)).toBe(740);
  });

  it("parses Kamino user obligations and serves financing route fail-closed", async () => {
    const pos = parseKaminoObligations([
      {
        refreshedStats: {
          userTotalDeposit: "2500.5",
          userTotalBorrow: "500.1",
          borrowLimit: "1850.0",
        },
      },
    ]);
    expect(pos).toEqual({
      depositsUsd: 2500.5,
      borrowsUsd: 500.1,
      ltvPct: 20,
      borrowLimitUsd: 1850,
    });

    const route = createFinancingRoute({
      clock: fixedClock(),
      fetchFn: async () => new Response("down", { status: 503 }),
    });
    const res = await route.handler({
      req: new Request("http://test/api/v1/account/financing"),
      params: {},
      query: undefined,
      body: undefined,
      now: unixMs(1_700_000_000_000),
      signal: new AbortController().signal,
      client: "127.0.0.1",
      log: captureLog(),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reserves: unknown[]; kaminoPosition: unknown };
    expect(body.reserves).toEqual([]);
    expect(body.kaminoPosition).toBeNull();
  });
});
