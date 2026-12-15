import { mint, unixMs } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import type { CandleQuery } from "../types";
import { fetchCandles, ohlcvRequest, parseOhlcv } from "./ohlcv";

const SOL = mint("So11111111111111111111111111111111111111112");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
// A pool listed as JUP (base) / SOL (quote): SOL is the quote side of the pool.
const JUP_SOL = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const FIXTURE = loadFixture(new URL("./fixtures/", import.meta.url), "ohlcv-pair.constructed.json");
const NOON = 1_796_904_000_000;
const E18 = 10n ** 18n;

const query: CandleQuery = {
  pool: JUP_SOL,
  timeframe: "minute",
  currency: "token",
  token: SOL,
  beforeMs: unixMs(NOON),
  limit: 3,
};

describe("ohlcvRequest", () => {
  it("sends aggregate 1, before_timestamp in seconds, limit, currency and token", () => {
    const route = routeOf("keyless", ohlcvRequest({ ...query, beforeMs: unixMs(NOON + 999) }));
    expect(route).toBe(
      `GET https://api.geckoterminal.com/api/v2/networks/solana/pools/${JUP_SOL}/ohlcv/minute` +
        `?aggregate=1&before_timestamp=1796904000&limit=3&currency=token&token=${SOL}`,
    );
    expect(routeOf("analyst", ohlcvRequest({ ...query, timeframe: "second" }))).toContain(
      "/onchain/networks/solana/pools/",
    );
  });

  it("refuses a limit outside 1..1000", () => {
    expect(() => ohlcvRequest({ ...query, limit: 0 })).toThrow(RangeError);
    expect(() => ohlcvRequest({ ...query, limit: 1001 })).toThrow(RangeError);
  });
});

describe("parseOhlcv", () => {
  it("reads a pool where the mint is the quote side: meta.base is the requested token", () => {
    const series = parseOhlcv(FIXTURE, query, unixMs(NOON));
    expect(series?.base).toBe(SOL);
    expect(series?.quote).toBe(JUP);
    expect(series?.candles.map((c) => c.start)).toEqual([
      NOON - 180_000,
      NOON - 120_000,
      NOON - 60_000,
    ]);
    expect(series?.candles[2]).toEqual({
      start: NOON - 60_000,
      open: (2505n * E18) / 10n,
      high: (25125n * E18) / 100n,
      low: (24975n * E18) / 100n,
      close: (250875n * E18) / 1000n,
      volume: 1200.5,
    });
    expect(series?.candles.map((c) => c.volume)).toEqual([1000, 900.25, 1200.5]);
  });

  it("retains null volume when index [5] is absent, negative, or non-numeric", () => {
    const body = {
      data: {
        attributes: {
          ohlcv_list: [
            [1_796_903_820, 1, 2, 1, 1.5],
            [1_796_903_880, 1, 2, 1, 1.5, -5],
            [1_796_903_940, 1, 2, 1, 1.5, 0],
          ],
        },
      },
      meta: (FIXTURE as { meta: unknown }).meta,
    };
    const series = parseOhlcv(body, query, unixMs(NOON));
    expect(series?.candles.map((c) => c.volume)).toEqual([null, null, 0]);
  });

  it("refuses a response whose meta.base is not the requested token (C1)", () => {
    expect(parseOhlcv(FIXTURE, { ...query, token: JUP }, unixMs(NOON))).toBeNull();
    const swapped = structuredClone(FIXTURE) as { meta: { base: unknown; quote: unknown } };
    [swapped.meta.base, swapped.meta.quote] = [swapped.meta.quote, swapped.meta.base];
    expect(parseOhlcv(swapped, query, unixMs(NOON))).toBeNull();
  });

  it("parses E-notation prices exactly in USD", () => {
    const body = {
      data: {
        attributes: { ohlcv_list: [[1_796_903_940, 1.2e-5, 1.25e-5, 1.15e-5, 1.234567e-5, 1]] },
      },
      meta: { base: { address: BONK }, quote: { address: SOL } },
    };
    const series = parseOhlcv(body, { ...query, token: BONK, currency: "usd" }, unixMs(NOON));
    expect(series?.quote).toBe("usd");
    expect(series?.candles[0]?.close).toBe(12_345_670_000_000n);
    expect(series?.candles[0]?.low).toBe(11_500_000_000_000n);
  });

  it.each([
    ["misaligned stamp", [[1_796_903_941, 1, 1, 1, 1, 0]]],
    ["low above high", [[1_796_903_940, 1, 1, 2, 1, 0]]],
    ["close outside range", [[1_796_903_940, 1, 2, 1, 3, 0]]],
    ["zero price", [[1_796_903_940, 1, 1, 0, 1, 0]]],
    ["short row", [[1_796_903_940, 1, 1]]],
    [
      "duplicate stamps",
      [
        [1_796_903_940, 1, 1, 1, 1, 0],
        [1_796_903_940, 1, 1, 1, 1, 0],
      ],
    ],
  ])("refuses %s", (_name, rows) => {
    const body = {
      data: { attributes: { ohlcv_list: rows } },
      meta: (FIXTURE as { meta: unknown }).meta,
    };
    expect(parseOhlcv(body, query, unixMs(NOON))).toBeNull();
  });
});

describe("fetchCandles", () => {
  it("maps a refused response to bad_response", async () => {
    const h = harness("keyless", {
      [routeOf("keyless", ohlcvRequest(query))]: { json: FIXTURE },
      [routeOf("keyless", ohlcvRequest({ ...query, token: JUP }))]: { json: FIXTURE },
    });
    expect((await fetchCandles(h.call, query, "report")).ok).toBe(true);
    expect(await fetchCandles(h.call, { ...query, token: JUP }, "report")).toEqual({
      ok: false,
      reason: "bad_response",
      retryAt: null,
    });
  });
});
