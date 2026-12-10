import { type Mint, mint } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import { fetchOnchainPrices, onchainPriceRequest, parseOnchainPrice } from "./onchain-price";

/** A distinct, valid address per index. */
const fakeMint = (i: number): Mint => mint(base58Encode(new Uint8Array(32).fill(i + 1)));

const body = (prices: Record<string, string | null>) => ({
  data: { id: "x", type: "simple_token_price", attributes: { token_prices: prices } },
});

describe("onchainPriceRequest", () => {
  it("puts the addresses in the path, comma separated, on the on-chain host", () => {
    const a = fakeMint(0);
    const b = fakeMint(1);
    expect(routeOf("keyless", onchainPriceRequest([a, b]))).toBe(
      `GET https://api.geckoterminal.com/api/v2/simple/networks/solana/token_price/${a},${b}`,
    );
    expect(routeOf("demo", onchainPriceRequest([a]))).toBe(
      `GET https://api.coingecko.com/api/v3/onchain/simple/networks/solana/token_price/${a}`,
    );
  });
});

describe("parseOnchainPrice", () => {
  it("parses decimal strings exactly and leaves observedAt null (no source time)", () => {
    const a = fakeMint(0);
    const parsed = parseOnchainPrice(
      body({ [a]: "0.000012345678901234567890123456789012345678" }),
      [a],
      5 as never,
    );
    expect(parsed?.get(a)).toEqual({
      value: { value: 12_345_678_901_234n, base: a, quote: "usd" },
      source: { id: "geckoterminal", endpoint: "GT simple token_price" },
      observedAt: null,
      fetchedAt: 5,
    });
  });

  it("leaves null, empty and missing prices absent; refuses a wrong shape", () => {
    const [a, b, c] = [fakeMint(0), fakeMint(1), fakeMint(2)];
    const parsed = parseOnchainPrice(body({ [a]: null, [b]: "" }), [a, b, c], 5 as never);
    expect(parsed?.size).toBe(0);
    expect(parseOnchainPrice({ data: [] }, [a], 5 as never)).toBeNull();
  });
});

describe("fetchOnchainPrices", () => {
  it("chunks 65 mints into calls of 30, 30 and 5", async () => {
    const mints = Array.from({ length: 65 }, (_, i) => fakeMint(i));
    const chunks = [mints.slice(0, 30), mints.slice(30, 60), mints.slice(60)];
    const routes = Object.fromEntries(
      chunks.map((chunk) => [
        routeOf("analyst", onchainPriceRequest(chunk)),
        { json: body(Object.fromEntries(chunk.map((m) => [m, "2.5"]))) },
      ]),
    );
    const h = harness("analyst", routes);
    const result = await fetchOnchainPrices(h.call, [...mints, mints[0] as Mint], "interactive");
    expect(h.calls).toHaveLength(3);
    expect(result.ok && result.value.prices.size).toBe(65);
    expect(result.ok && [...result.value.prices.values()].every((p) => p.observedAt === null)).toBe(
      true,
    );
  });

  it("keeps the answered chunk when another fails", async () => {
    const mints = Array.from({ length: 31 }, (_, i) => fakeMint(i));
    const h = harness("analyst", {
      [routeOf("analyst", onchainPriceRequest(mints.slice(0, 30)))]: { status: 500 },
      [routeOf("analyst", onchainPriceRequest(mints.slice(30)))]: {
        json: body({ [mints[30] as Mint]: "1" }),
      },
    });
    const result = await fetchOnchainPrices(h.call, mints, "interactive");
    expect(result.ok && result.value.prices.size).toBe(1);
    expect(result.ok && result.value.failed).toHaveLength(30);
  });
});
