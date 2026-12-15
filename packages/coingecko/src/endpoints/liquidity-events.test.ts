import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createLiquidityEventsLoader,
  LIQUIDITY_EVENTS_TTL_MS,
  liquidityEventsRequest,
  parseLiquidityEvents,
} from "./liquidity-events";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const POOL = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const NOW = unixMs(1_797_000_000_000);

const CONSTRUCTED = {
  data: [
    {
      id: "ev-1",
      type: "liquidity_event",
      attributes: {
        kind: "add",
        block_number: 300123456,
        block_timestamp: "2026-12-15T10:00:00Z",
        tx_hash: "5xSigAdd111",
        tx_from_address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
        base_token_address: SOL,
        quote_token_address: USDC,
        base_token_amount: "10.5",
        quote_token_amount: "1575.0",
        base_token_price_in_usd: "150.0",
        quote_token_price_in_usd: "1.0",
        volume_in_usd: "3150.0",
      },
    },
    {
      id: "ev-2",
      type: "liquidity_event",
      attributes: {
        kind: "remove",
        base_token_address: SOL,
        quote_token_address: USDC,
        base_token_amount: "2.0",
        quote_token_amount: "300.0",
        volume_in_usd: "600.0",
      },
    },
    {
      id: "ev-bad",
      type: "liquidity_event",
      attributes: { kind: "swap" },
    },
  ],
};

describe("coingecko liquidity-events endpoint", () => {
  it("targets /onchain/networks/solana/pools/{pool}/liquidity_events on Analyst", () => {
    expect(routeOf("analyst", liquidityEventsRequest(POOL))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/${POOL}/liquidity_events`,
    );
  });

  it("parses add/remove liquidity events and fails closed on invalid body", () => {
    const parsed = parseLiquidityEvents(POOL, CONSTRUCTED, NOW);
    expect(parsed?.events).toHaveLength(2);
    expect(parsed?.events[0]).toEqual({
      id: "ev-1",
      kind: "add",
      blockNumber: 300123456n,
      blockTimestamp: unixMs(Date.parse("2026-12-15T10:00:00Z")),
      txHash: "5xSigAdd111",
      txFromAddress: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
      baseTokenAddress: SOL,
      quoteTokenAddress: USDC,
      baseTokenAmount: "10.5",
      quoteTokenAmount: "1575.0",
      baseTokenPriceUsd: 150,
      quoteTokenPriceUsd: 1,
      volumeUsd: 3150,
    });
    expect(parsed?.events[1]?.kind).toBe("remove");
    expect(parseLiquidityEvents(POOL, {}, NOW)).toBeNull();
  });

  it("rejects invalid pool addresses and caches valid responses for 2m", async () => {
    let calls = 0;
    const h = harness("analyst", {
      [routeOf("analyst", liquidityEventsRequest(POOL))]: () => {
        calls += 1;
        return { json: CONSTRUCTED };
      },
    });
    const load = createLiquidityEventsLoader(h.call, h.clock);

    expect(await load("not-a-pool")).toEqual({ ok: false, reason: "bad_response", retryAt: null });
    expect(calls).toBe(0);

    const [a, b] = await Promise.all([load(POOL), load(POOL)]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);

    h.clock.advance(LIQUIDITY_EVENTS_TTL_MS - 1);
    expect((await load(POOL)).ok).toBe(true);
    expect(calls).toBe(1);

    h.clock.advance(2);
    expect((await load(POOL)).ok).toBe(true);
    expect(calls).toBe(2);
    expect(LIQUIDITY_EVENTS_TTL_MS).toBeLessThanOrEqual(24 * 60 * 60_000);
  });
});
