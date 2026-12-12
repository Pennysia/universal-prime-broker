import { mint, unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { describe, expect, it } from "vitest";
import type { CgCall, CgCallRequest, CgCallResult } from "../call";
import {
  createTopHoldersLoader,
  parseTopHolders,
  TOP_HOLDERS_TTL_MS,
  topHoldersRequest,
} from "./top-holders";

const NOW = unixMs(1_797_000_000_000);
const SOL_MINT = mint("So11111111111111111111111111111111111111112");
const HOLDER_1 = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const HOLDER_2 = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const HOLDER_3 = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";

describe("coingecko solana top-holders endpoint", () => {
  it("builds onchain top_holders request", () => {
    expect(topHoldersRequest(SOL_MINT)).toEqual({
      host: "onchain",
      path: `/networks/solana/tokens/${SOL_MINT}/top_holders`,
      query: {},
      endpoint: "CG solana/token/top_holders",
    });
  });

  it("parses holders, computes top10Pct & top20Pct, and leaves missing fields null", () => {
    const parsed = parseTopHolders(
      SOL_MINT,
      {
        data: {
          id: `solana_${SOL_MINT}`,
          type: "token_top_holders",
          attributes: {
            last_updated_timestamp: "2026-12-13T05:00:00Z",
            holders: [
              {
                rank: 2,
                address: HOLDER_2,
                label: null,
                amount: "500000.25",
                percentage: "8.5",
                value: "90000000",
              },
              {
                rank: 1,
                address: HOLDER_1,
                label: "Exchange Hot Wallet",
                amount: "1200000",
                percentage: "14.25",
                value_usd: "216000000",
              },
              {
                rank: 3,
                address: "not-a-valid-address",
                amount: "100",
                percentage: "1",
              },
            ],
          },
        },
      },
      NOW,
    );

    expect(parsed).toEqual({
      mint: SOL_MINT,
      holders: [
        {
          rank: 1,
          address: HOLDER_1,
          label: "Exchange Hot Wallet",
          amount: "1200000",
          percentage: 14.25,
          valueUsd: 216_000_000,
        },
        {
          rank: 2,
          address: HOLDER_2,
          label: null,
          amount: "500000.25",
          percentage: 8.5,
          valueUsd: 90_000_000,
        },
      ],
      top10Pct: 22.75,
      top20Pct: 22.75,
      observedAt: unixMs(Date.parse("2026-12-13T05:00:00Z")),
    });
  });

  it("distinguishes top10Pct from top20Pct and returns null when percentages are missing", () => {
    const missingPct = parseTopHolders(
      SOL_MINT,
      {
        data: {
          attributes: {
            holders: [{ rank: 1, address: HOLDER_1, amount: "100" }],
          },
        },
      },
      NOW,
    );
    expect(missingPct?.top10Pct).toBeNull();
    expect(missingPct?.top20Pct).toBeNull();
    expect(missingPct?.holders[0]?.valueUsd).toBeNull();

    const twenty = Array.from({ length: 15 }, (_, i) => ({
      rank: i + 1,
      address: i % 2 === 0 ? HOLDER_1 : HOLDER_3,
      percentage: "2",
    }));
    const full = parseTopHolders(SOL_MINT, { data: { attributes: { holders: twenty } } }, NOW);
    expect(full?.top10Pct).toBe(20);
    expect(full?.top20Pct).toBe(30);
    expect(full?.observedAt).toBe(NOW);

    // Fails closed on malformed payloads.
    expect(parseTopHolders(SOL_MINT, {}, NOW)).toBeNull();
    expect(parseTopHolders(SOL_MINT, { data: { attributes: {} } }, NOW)).toBeNull();
  });

  it("caches per mint for 10m, deduplicates single-flight, and fails closed on errors", async () => {
    const clock = fixedClock(NOW);
    let calls = 0;
    let failNext = true;
    const seen: CgCallRequest[] = [];

    const call: CgCall = async (req): Promise<CgCallResult> => {
      calls += 1;
      seen.push(req);
      if (failNext) {
        return { ok: false, reason: "plan_error", retryAt: null, errorCode: 401 };
      }
      return {
        ok: true,
        fetchedAt: clock.now(),
        json: {
          data: {
            attributes: {
              holders: [{ rank: 1, address: HOLDER_1, percentage: "5.5", value: "1000000" }],
            },
          },
        },
      };
    };

    const loader = createTopHoldersLoader(call, clock);

    // Invalid mint fails closed without calling network.
    const badMint = await loader.load("bad-mint" as never);
    expect(badMint).toEqual({ ok: false, reason: "bad_response", retryAt: null });
    expect(calls).toBe(0);

    // Errors are never cached.
    const err = await loader.load(SOL_MINT);
    expect(err).toEqual({ ok: false, reason: "plan_error", retryAt: null });
    expect(calls).toBe(1);

    failNext = false;
    const [r1, r2] = await Promise.all([loader.load(SOL_MINT), loader.load(SOL_MINT)]);
    expect(r1.ok && r2.ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(TOP_HOLDERS_TTL_MS - 1_000);
    const cached = await loader.load(SOL_MINT);
    expect(cached.ok).toBe(true);
    expect(calls).toBe(2);

    clock.advance(2_000);
    const refreshed = await loader.load(SOL_MINT);
    expect(refreshed.ok).toBe(true);
    expect(calls).toBe(3);
    expect(seen[0]?.host).toBe("onchain");
  });
});
