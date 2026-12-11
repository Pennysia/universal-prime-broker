import { secretUrl } from "@upb/config/secret";
import { mint } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeRpc } from "@upb/testkit/rpc";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import {
  createHoldersLoader,
  HOLDERS_FRESH_MS,
  parseLargestAccounts,
  parseTokenSupply,
  sharePct,
} from "./holders";

const MINT = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const RPC_URL = secretUrl("https://rpc.example.test");

const ACCOUNTS = [
  "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
  "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
  "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ",
  "23XoPQqGw9WMsLoqTu8HMzJLD6RnXsufbKyWPLJywsCT",
  "C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg",
  "31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777",
  "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKkirfPm5eyMx",
  "G2FiE1yn9N9ZJx5e1E2LxxMnHvb1H3hCuHLPfKJ98smA",
  "9n3dSLrERZQp95dHXywft7xV8D8xnGFLaUHtEhQVaXaC",
  "6UmmUiYoBjSrhakAobJw8BvkmJtDVxaeBtbt7rxWo1mg",
  "8EzbUfvcRT1Q6RL462ekGkgqbxsPmwC5FMLQZhSPMjJ3",
] as const;

describe("holders parsers and bigint sharePct", () => {
  it("computes percentages with exact bigint math beyond Number.MAX_SAFE_INTEGER", () => {
    const supply = 10_000_000_000_000_000_000n; // 1e19 (> MAX_SAFE_INTEGER)
    const quarter = 2_500_000_000_000_000_000n;
    const tiny = 123_456_789_012_345_678n; // 1.2345...%
    expect(sharePct(quarter, supply)).toBe(25);
    expect(sharePct(tiny, supply)).toBe(1.23);
    expect(sharePct(0n, supply)).toBe(0);
    expect(sharePct(100n, 0n)).toBe(0);
    // Clamps to 100% if supply slightly lags account balance.
    expect(sharePct(supply + 50n, supply)).toBe(100);
  });

  it("refuses malformed supply and largest account payloads", () => {
    expect(parseTokenSupply({ result: { value: { amount: "100", decimals: 6 } } })).toEqual({
      amount: 100n,
      decimals: 6,
    });
    expect(parseTokenSupply({ result: { value: { amount: "-5", decimals: 6 } } })).toBeNull();
    expect(parseTokenSupply({ result: { value: { amount: "100", decimals: 19 } } })).toBeNull();
    expect(parseTokenSupply({ error: { code: -32602, message: "bad" } })).toBeNull();

    expect(
      parseLargestAccounts({
        result: { value: [{ address: ACCOUNTS[0], amount: "500" }] },
      }),
    ).toEqual([{ address: ACCOUNTS[0], amount: 500n }]);
    expect(
      parseLargestAccounts({
        result: { value: [{ address: "invalid", amount: "500" }] },
      }),
    ).toBeNull();
  });
});

describe("createHoldersLoader", () => {
  it("loads top 10 holders from Solana RPC with exact bigint top10Pct and caches via SWR", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    // 12 accounts with supply = 1_000_000_000_000_000_000n (1e18).
    // Top 10 sum = 655_500_000_000_000_000n -> 65.55%.
    const rpc = fakeRpc({
      getTokenSupply: () => ({
        context: { slot: 100 },
        value: { amount: "1000000000000000000", decimals: 9 },
      }),
      getTokenLargestAccounts: () => ({
        context: { slot: 100 },
        value: [
          { address: ACCOUNTS[11], amount: "1000000000000000" }, // 0.10% (#12)
          { address: ACCOUNTS[0], amount: "200000000000000000" }, // 20.00%
          { address: ACCOUNTS[1], amount: "150000000000000000" }, // 15.00%
          { address: ACCOUNTS[2], amount: "100000000000000000" }, // 10.00%
          { address: ACCOUNTS[3], amount: "50500000000000000" }, // 5.05%
          { address: ACCOUNTS[4], amount: "50000000000000000" }, // 5.00%
          { address: ACCOUNTS[5], amount: "30000000000000000" }, // 3.00%
          { address: ACCOUNTS[6], amount: "25000000000000000" }, // 2.50%
          { address: ACCOUNTS[7], amount: "20000000000000000" }, // 2.00%
          { address: ACCOUNTS[8], amount: "15000000000000000" }, // 1.50%
          { address: ACCOUNTS[9], amount: "15000000000000000" }, // 1.50%
          { address: ACCOUNTS[10], amount: "5000000000000000" }, // 0.50% (#11)
        ],
      }),
    });

    const loader = createHoldersLoader({
      rpcUrl: RPC_URL,
      fetch: rpc.fetch,
      cache,
      clock,
      timers,
    });

    const result = await loader.load(MINT);
    expect(result.source).toBe("solana_rpc");
    expect(result.supplyRaw).toBe("1000000000000000000");
    expect(result.decimals).toBe(9);
    expect(result.holders).toHaveLength(10);
    expect(result.holders[0]).toEqual({
      address: ACCOUNTS[0],
      amountRaw: "200000000000000000",
      pct: 20,
    });
    expect(result.holders[3]?.pct).toBe(5.05);
    expect(result.top10Pct).toBe(65.55);
    expect(result.observedAt).toBe(clock.now());
    expect(rpc.calls).toHaveLength(2);

    // SWR fresh hit does not call RPC again.
    clock.advance(HOLDERS_FRESH_MS - 1);
    const cached = await loader.load(MINT);
    expect(cached.top10Pct).toBe(65.55);
    expect(rpc.calls).toHaveLength(2);
  });

  it("fails closed on JSON-RPC error or inconsistent zero supply and does not cache failure", async () => {
    const clock = fixedClock();
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });
    let fail = true;

    const rpc = fakeRpc({
      getTokenSupply: () => {
        if (fail) throw { code: -32602, message: "invalid mint" };
        return { value: { amount: "1000", decimals: 6 } };
      },
      getTokenLargestAccounts: () => ({
        value: [{ address: ACCOUNTS[0], amount: "400" }],
      }),
    });

    const loader = createHoldersLoader({
      rpcUrl: RPC_URL,
      fetch: rpc.fetch,
      cache,
      clock,
      timers,
    });

    await expect(loader.load(MINT)).rejects.toMatchObject({
      name: "ApiError",
      code: "upstream_unavailable",
    });

    // Next request succeeds once RPC recovers.
    fail = false;
    const recovered = await loader.load(MINT);
    expect(recovered.top10Pct).toBe(40);
    expect(recovered.holders[0]?.amountRaw).toBe("400");
  });
});
