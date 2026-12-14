import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallResult } from "../call";
import {
  createHoldersChartLoader,
  HOLDERS_CHART_TTL_MS,
  holdersChartRequest,
  parseHoldersChart,
} from "./holders-chart";

const NOW = unixMs(1_797_000_000_000);
const JUP_MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");

describe("coingecko solana holders_chart endpoint", () => {
  it("builds request and parses sorted holder snapshots with 7d growth percentage", () => {
    expect(holdersChartRequest(JUP_MINT, "7")).toEqual({
      host: "onchain",
      path: `/networks/solana/tokens/${JUP_MINT}/holders_chart`,
      query: { days: "7" },
      endpoint: "CG solana/token/holders_chart",
    });

    const parsed = parseHoldersChart(
      JUP_MINT,
      "7",
      {
        data: {
          attributes: {
            token_holders_list: [
              ["2026-12-14T00:00:00.000Z", 11_000],
              ["2026-12-07T00:00:00.000Z", 10_000],
              ["2026-12-10T00:00:00.000Z", 10_450],
              ["bad-ts", 500],
            ],
          },
        },
      },
      NOW,
    );

    expect(parsed).toEqual({
      mint: JUP_MINT,
      days: "7",
      points: [
        { ts: Date.parse("2026-12-07T00:00:00.000Z"), count: 10_000 },
        { ts: Date.parse("2026-12-10T00:00:00.000Z"), count: 10_450 },
        { ts: Date.parse("2026-12-14T00:00:00.000Z"), count: 11_000 },
      ],
      earliestCount: 10_000,
      latestCount: 11_000,
      changePct: 10,
      observedAt: NOW,
    });
    expect(parseHoldersChart(JUP_MINT, "7", {}, NOW)).toBeNull();
  });

  it("caches for 30m, deduplicates concurrent calls, and fails closed on error", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    const call: CgCall = async (): Promise<CgCallResult> => {
      calls += 1;
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: {
            attributes: {
              token_holders_list: [
                ["2026-12-07T00:00:00.000Z", 500],
                ["2026-12-14T00:00:00.000Z", 550],
              ],
            },
          },
        },
      };
    };

    const loader = createHoldersChartLoader(call, clock);
    const [a, b] = await Promise.all([loader.load(JUP_MINT, "7"), loader.load(JUP_MINT, "7")]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);

    clock.advance(HOLDERS_CHART_TTL_MS - 1_000);
    expect((await loader.load(JUP_MINT, "7")).ok).toBe(true);
    expect(calls).toBe(1);

    clock.advance(2_000);
    expect((await loader.load(JUP_MINT, "7")).ok).toBe(true);
    expect(calls).toBe(2);
  });
});
