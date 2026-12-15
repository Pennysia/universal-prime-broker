import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createSolanaTokenListLoader,
  parseSolanaTokenList,
  solanaTokenListRequest,
  TOKEN_LIST_TTL_MS,
} from "./token-list";

const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const CONSTRUCTED_LIST = {
  name: "CoinGecko",
  timestamp: "2026-12-15T12:00:00.000Z",
  tokens: [
    {
      chainId: 101,
      address: SOL,
      symbol: "SOL",
      name: "Wrapped SOL",
      decimals: 9,
      logoURI: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
    },
    {
      chainId: 101,
      address: USDC,
      symbol: "USDC",
      name: "USD Coin",
      decimals: 6,
      logoURI: "https://evil.example.com/logo.png",
    },
    {
      chainId: 101,
      address: "not-a-solana-mint!",
      symbol: "BAD",
      name: "Bad Mint",
      decimals: 6,
    },
    {
      chainId: 101,
      address: SOL,
      symbol: "DUP",
      name: "Duplicate SOL",
      decimals: 9,
    },
  ],
};

describe("endpoints/token-list", () => {
  it("parses valid Solana entries, deduplicates mints, and strips non-CG logos", () => {
    const parsed = parseSolanaTokenList(CONSTRUCTED_LIST, unixMs(1_797_000_000_000));
    expect(parsed).not.toBeNull();
    expect(parsed?.tokens).toHaveLength(2);
    expect(parsed?.byMint.get(mint(SOL))).toEqual({
      address: mint(SOL),
      symbol: "SOL",
      name: "Wrapped SOL",
      decimals: 9,
      logoUrl: "https://coin-images.coingecko.com/coins/images/4128/large/solana.png",
    });
    expect(parsed?.byMint.get(mint(USDC))?.logoUrl).toBeNull();
    expect(parsed?.timestamp).toBe(Date.parse("2026-12-15T12:00:00.000Z"));
  });

  it("returns null on malformed payloads", () => {
    expect(parseSolanaTokenList(null, unixMs(1))).toBeNull();
    expect(parseSolanaTokenList({}, unixMs(1))).toBeNull();
    expect(parseSolanaTokenList({ tokens: "bad" }, unixMs(1))).toBeNull();
  });

  it("caches in memory for 6 hours and deduplicates concurrent loads", async () => {
    const req = solanaTokenListRequest();
    const { call, clock, calls } = harness("demo", {
      [routeOf("demo", req)]: { json: CONSTRUCTED_LIST },
    });
    const load = createSolanaTokenListLoader(call, clock);

    const [a, b] = await Promise.all([load(), load()]);
    expect(a.ok && a.value.tokens).toHaveLength(2);
    expect(b.ok && b.value.tokens).toHaveLength(2);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + TOKEN_LIST_TTL_MS - 1_000));
    expect((await load()).ok).toBe(true);
    expect(calls).toHaveLength(1);

    clock.set(unixMs(clock.now() + 2_000));
    expect((await load()).ok).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("never caches failed responses", async () => {
    const req = solanaTokenListRequest();
    let count = 0;
    const { call, clock } = harness("demo", {
      [routeOf("demo", req)]: () => {
        count += 1;
        return count === 1 ? { status: 500 } : { json: CONSTRUCTED_LIST };
      },
    });
    const load = createSolanaTokenListLoader(call, clock);
    expect(await load()).toMatchObject({ ok: false, reason: "unreachable" });
    expect((await load()).ok).toBe(true);
    expect(count).toBe(2);
  });
});
