import { unixMs } from "@upb/core/model/amount";
import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { createCacheFactory } from "../../infra/cache";
import { createFearGreedLoader, parseFearGreed } from "./fear-greed";

const NOW = unixMs(1_797_163_200_000);

describe("fear-greed loader", () => {
  it("parses valid Alternative.me payload and rejects malformed or out-of-range values", () => {
    expect(
      parseFearGreed(
        {
          data: [{ value: "15", value_classification: "Extreme Fear", timestamp: "1797120000" }],
        },
        NOW,
      ),
    ).toEqual({
      value: 15,
      classification: "Extreme Fear",
      observedAt: unixMs(1_797_120_000_000),
    });

    expect(
      parseFearGreed({ data: [{ value: "101", value_classification: "Greed" }] }, NOW),
    ).toBeNull();
    expect(
      parseFearGreed({ data: [{ value: "-5", value_classification: "Fear" }] }, NOW),
    ).toBeNull();
    expect(parseFearGreed({ data: [{ value: "50", value_classification: "" }] }, NOW)).toBeNull();
    expect(parseFearGreed({ data: [] }, NOW)).toBeNull();
    expect(parseFearGreed(null, NOW)).toBeNull();
  });

  it("caches valid results in-memory and fails closed without caching errors", async () => {
    const clock = fixedClock(NOW);
    const timers = fakeTimers(clock);
    const log = captureLog();
    const cache = createCacheFactory({ clock, log, timers });

    let calls = 0;
    const loader = createFearGreedLoader({
      clock,
      cache,
      fetch: async () => {
        calls += 1;
        if (calls === 1) return new Response("upstream down", { status: 503 });
        return new Response(
          JSON.stringify({
            data: [{ value: "62", value_classification: "Greed", timestamp: "1797120000" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    // First call fails -> fails closed to null and does not cache the failure.
    expect(await loader.load()).toBeNull();
    // Second call succeeds -> cached for subsequent reads.
    const live = await loader.load();
    expect(live).toEqual({
      value: 62,
      classification: "Greed",
      observedAt: unixMs(1_797_120_000_000),
    });
    expect(await loader.load()).toEqual(live);
    expect(calls).toBe(2);
  });
});
