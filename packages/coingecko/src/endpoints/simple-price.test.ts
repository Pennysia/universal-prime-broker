import { mint } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import { fetchSimplePrices, parseSimplePrice, simplePriceRequest } from "./simple-price";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const WIF = mint("EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm");

const FIXTURE = loadFixture(
  new URL("./fixtures/", import.meta.url),
  "simple-price.constructed.json",
);
const FETCHED = 1_765_368_030_000;

describe("parseSimplePrice", () => {
  const prices = parseSimplePrice(FIXTURE, [SOL, USDC, BONK, JUP, WIF], FETCHED as never);

  it("maps last_updated_at (seconds) to observedAt and keeps the fetch time apart", () => {
    expect(prices?.get(SOL)).toEqual({
      value: { value: 123_450_000_000_000_000_000n, base: SOL, quote: "usd" },
      source: { id: "coingecko", endpoint: "CG simple token_price" },
      observedAt: 1_765_368_000_000,
      fetchedAt: FETCHED,
    });
    expect(prices?.get(USDC)?.value.value).toBe(999_800_000_000_000_000n);
  });

  it("parses exponent notation exactly and leaves a missing timestamp null", () => {
    expect(prices?.get(BONK)?.value.value).toBe(15_000_000_000_000n);
    expect(prices?.get(BONK)?.observedAt).toBeNull();
  });

  it("leaves a null price and an omitted mint absent, never 0", () => {
    expect(prices?.has(JUP)).toBe(false);
    expect(prices?.has(WIF)).toBe(false);
    expect(prices?.size).toBe(3);
  });

  it("refuses a body that is not an object keyed by address", () => {
    expect(parseSimplePrice([], [SOL], FETCHED as never)).toBeNull();
    expect(parseSimplePrice("x", [SOL], FETCHED as never)).toBeNull();
    expect(parseSimplePrice({}, [SOL], FETCHED as never)?.size).toBe(0);
  });
});

describe("fetchSimplePrices", () => {
  it("asks with include_last_updated_at, one address per keyless call", async () => {
    const one = (m: typeof SOL) => routeOf("keyless", simplePriceRequest([m]));
    const h = harness("keyless", {
      [one(SOL)]: { json: { [SOL]: { usd: 123.45, last_updated_at: 1_765_368_000 } } },
      [one(WIF)]: { json: {} },
    });
    const result = await fetchSimplePrices(h.call, [SOL, WIF], 1, "interactive");
    expect(
      h.calls.map((c) => new URL(c.request.url).searchParams.get("contract_addresses")),
    ).toEqual([SOL, WIF]);
    expect(new URL(h.calls[0]?.request.url ?? "").searchParams.get("include_last_updated_at")).toBe(
      "true",
    );
    expect(result.ok && [...result.value.prices.keys()]).toEqual([SOL]);
    expect(result.ok && result.value.failed).toEqual([]);
  });

  it("falls back to one address per call when a batch hits an address limit (10012)", async () => {
    const h = harness("demo", {
      [routeOf("demo", simplePriceRequest([SOL, USDC]))]: {
        status: 400,
        json: { error_code: 10012 },
      },
      [routeOf("demo", simplePriceRequest([SOL]))]: { json: { [SOL]: { usd: 100 } } },
      [routeOf("demo", simplePriceRequest([USDC]))]: { json: { [USDC]: { usd: 1 } } },
    });
    const result = await fetchSimplePrices(h.call, [SOL, USDC], 30, "interactive");
    expect(result.ok && result.value.prices.size).toBe(2);
    expect(h.calls).toHaveLength(3);
  });

  it("fails fast on 401/403 plan errors without splitting or calling further chunks", async () => {
    for (const status of [401, 403] as const) {
      const h = harness("demo", {
        [routeOf("demo", simplePriceRequest([SOL, USDC]))]: { status },
        [routeOf("demo", simplePriceRequest([BONK, JUP]))]: {
          json: { [BONK]: { usd: 1 }, [JUP]: { usd: 2 } },
        },
      });
      const result = await fetchSimplePrices(h.call, [SOL, USDC, BONK, JUP], 2, "interactive");
      expect(result).toEqual({ ok: false, reason: "plan_error", retryAt: null });
      expect(h.calls).toHaveLength(1);
    }
  });

  it("reports failed mints apart from unknown ones, and fails only when every call failed", async () => {
    const h = harness("keyless", {
      [routeOf("keyless", simplePriceRequest([SOL]))]: { json: { [SOL]: { usd: 100 } } },
      [routeOf("keyless", simplePriceRequest([USDC]))]: { status: 503 },
    });
    const partial = await fetchSimplePrices(h.call, [SOL, USDC], 1, "interactive");
    expect(partial.ok && partial.value.failed).toEqual([USDC]);
    const down = harness("keyless", {
      [routeOf("keyless", simplePriceRequest([USDC]))]: { status: 503 },
    });
    expect(await fetchSimplePrices(down.call, [USDC], 1, "interactive")).toEqual({
      ok: false,
      reason: "unreachable",
      retryAt: null,
    });
  });
});
