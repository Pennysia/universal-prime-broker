import { mint } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { createTtlCache, singleFlight } from "../cache";
import { harness, routeOf } from "../harness.test";
import { createPoolsLoader, POOLS_TTL_MS, parsePools, poolReserveUsd, poolsRequest } from "./pools";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const FIXTURE = loadFixture(
  new URL("./fixtures/", import.meta.url),
  "token-pools.constructed.json",
);

describe("parsePools", () => {
  it("reads address, dex and base/quote mints with the network prefix stripped", () => {
    expect(parsePools(FIXTURE)).toEqual([
      {
        address: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2",
        dex: "raydium",
        base: SOL,
        quote: USDC,
        reserveUsd: "1000000.5",
      },
      {
        address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
        dex: "orca",
        base: JUP,
        quote: SOL,
        reserveUsd: null,
      },
    ]);
  });

  it("keeps the reserve exactly, and null (never 0) when absent or malformed", () => {
    const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
    const body = (reserve: unknown) => ({
      data: [
        {
          attributes: {
            address: POOL,
            ...(reserve === undefined ? {} : { reserve_in_usd: reserve }),
          },
          relationships: {
            base_token: { data: { id: `solana_${SOL}` } },
            quote_token: { data: { id: `solana_${USDC}` } },
            dex: { data: { id: "raydium" } },
          },
        },
      ],
    });
    const reserveOf = (reserve: unknown) => parsePools(body(reserve))?.[0]?.reserveUsd;
    expect(reserveOf("81.2345")).toBe("81.2345");
    expect(reserveOf("10000.000")).toBe("10000");
    expect(reserveOf("0")).toBe("0");
    // 42 digits after the point: kept to 18, never rounded up.
    expect(reserveOf("0.123456789012345678999999999999999999999999")).toBe("0.123456789012345678");
    for (const bad of [undefined, null, "", "abc", "-5", "1e6", "1,000", " 81", 81.5, {}]) {
      expect(reserveOf(bad)).toBeNull();
    }
    expect(poolReserveUsd({ reserveUsd: "81.2345" })).toBe(81_234_500_000_000_000_000n);
    expect(poolReserveUsd({ reserveUsd: null })).toBeNull();
    expect(poolReserveUsd({ reserveUsd: "garbage" })).toBeNull();
  });

  it("refuses a body without a data array", () => {
    expect(parsePools({ data: {} })).toBeNull();
    expect(parsePools(null)).toBeNull();
    expect(parsePools({ data: [] })).toEqual([]);
  });
});

describe("createPoolsLoader", () => {
  const route = routeOf("keyless", poolsRequest(SOL));

  it("asks page 1 and caches the answer for an hour, single-flight", async () => {
    expect(route).toBe(
      `GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/${SOL}/pools?page=1`,
    );
    const h = harness("keyless", { [route]: { json: FIXTURE } });
    const pools = createPoolsLoader(h.call, h.clock);
    const [a, b] = await Promise.all([pools(SOL, "report"), pools(SOL, "report")]);
    expect(a).toEqual(b);
    expect(a.ok && a.value).toHaveLength(2);
    expect(h.calls).toHaveLength(1);
    h.clock.advance(POOLS_TTL_MS - 1);
    await pools(SOL, "report");
    expect(h.calls).toHaveLength(1);
    h.clock.advance(1);
    await pools(SOL, "report");
    expect(h.calls).toHaveLength(2);
  });

  it("never caches a failure; a 404 is no pools", async () => {
    let down = true;
    const h = harness("keyless", {
      [route]: () => (down ? { status: 503 } : { json: FIXTURE }),
      [routeOf("keyless", poolsRequest(JUP))]: { status: 404, json: { errors: [] } },
    });
    const pools = createPoolsLoader(h.call, h.clock);
    expect(await pools(SOL, "report")).toMatchObject({ ok: false, reason: "unreachable" });
    down = false;
    expect(await pools(SOL, "report")).toMatchObject({ ok: true });
    expect(await pools(JUP, "report")).toEqual({ ok: true, value: [] });
  });
});

describe("cache", () => {
  it("caps every entry at 24 hours and bounds the map", async () => {
    const h = harness("keyless", {});
    const cache = createTtlCache<number>(h.clock, 2);
    cache.set("a", 1, 7 * 24 * 60 * 60_000);
    h.clock.advance(24 * 60 * 60_000);
    expect(cache.get("a")).toBeUndefined();
    cache.set("a", 1, 1_000);
    cache.set("b", 2, 1_000);
    cache.set("c", 3, 1_000);
    expect(cache.size()).toBe(2);
    expect(cache.get("a")).toBeUndefined();
  });

  it("shares one promise per key while it runs", async () => {
    const flight = singleFlight<number>();
    let runs = 0;
    const load = async () => {
      runs += 1;
      return runs;
    };
    const [a, b] = await Promise.all([flight("k", load), flight("k", load)]);
    expect([a, b, runs]).toEqual([1, 1, 1]);
    expect(await flight("k", load)).toBe(2);
  });
});
