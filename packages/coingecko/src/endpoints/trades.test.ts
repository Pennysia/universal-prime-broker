import { mint, unixMs } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import { createTradesLoader, parseTrades, tradeOf, tradesRequest } from "./trades";

const SOL = mint("So11111111111111111111111111111111111111112");
const LONG = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const POOL = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const SENDER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

/** A constructed trade row in GeckoTerminal's shape (no captured values). */
export function tradeRow(fields: Record<string, unknown> = {}) {
  return {
    id: "trade",
    type: "trade",
    attributes: {
      block_number: 300_000_100,
      tx_hash: "hash-1",
      tx_from_address: SENDER,
      from_token_address: SOL,
      to_token_address: LONG,
      from_token_amount: "1.5",
      to_token_amount: "3000",
      block_timestamp: "2026-12-11T10:00:05Z",
      kind: "buy",
      is_anomalous: false,
      ...fields,
    },
  };
}

describe("pool trades", () => {
  it("asks /pools/{pool}/trades on the on-chain host", () => {
    expect(routeOf("keyless", tradesRequest({ pool: POOL }))).toBe(
      `GET https://api.geckoterminal.com/api/v2/networks/solana/pools/${POOL}/trades`,
    );
    expect(routeOf("demo", tradesRequest({ pool: POOL }))).toContain(
      "/onchain/networks/solana/pools/",
    );
  });

  it("keeps slot, time, sender, mints and exact amounts", () => {
    expect(tradeOf(tradeRow())).toEqual({
      txHash: "hash-1",
      sender: SENDER,
      slot: 300_000_100n,
      at: Date.parse("2026-12-11T10:00:05Z"),
      fromMint: SOL,
      toMint: LONG,
      fromAmount: 1_500_000_000_000_000_000n,
      toAmount: 3_000n * 10n ** 18n,
      anomalous: false,
    });
  });

  it("sorts oldest first by slot", () => {
    const trades = parseTrades({
      data: [
        tradeRow({ block_number: 3, tx_hash: "c" }),
        tradeRow({ block_number: 1, tx_hash: "a" }),
        tradeRow({ block_number: 2, tx_hash: "b" }),
      ],
    });
    expect(trades?.map((t) => t.txHash)).toEqual(["a", "b", "c"]);
  });

  it("refuses the whole answer when one trade is unreadable", () => {
    for (const bad of [
      { block_number: null },
      { block_number: -1 },
      { tx_hash: "" },
      { from_token_address: "not-a-mint" },
      { to_token_address: SOL },
      { from_token_amount: 1.5 },
      { to_token_amount: "-3" },
      { block_timestamp: "yesterday" },
      { is_anomalous: "no" },
    ]) {
      expect(parseTrades({ data: [tradeRow(), tradeRow(bad)] })).toBeNull();
    }
    expect(parseTrades({ data: {} })).toBeNull();
  });

  it("keeps an answer 60 s and never keeps a failure", async () => {
    const route = routeOf("keyless", tradesRequest({ pool: POOL }));
    let status = 503;
    const h = harness("keyless", {
      [route]: () => ({ status, json: { data: [tradeRow()] } }),
    });
    const load = createTradesLoader(h.call, h.clock);
    expect((await load({ pool: POOL }, "report")).ok).toBe(false);
    status = 200;
    const first = await load({ pool: POOL }, "report");
    expect(first.ok && first.value.trades).toHaveLength(1);
    await load({ pool: POOL }, "report");
    expect(h.calls).toHaveLength(2);
    h.clock.set(unixMs(h.clock.now() + 60_000));
    await load({ pool: POOL }, "report");
    expect(h.calls).toHaveLength(3);
  });
});
