import { unixMs, wallet } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { harness, routeOf } from "../harness.test";
import {
  createWalletTradesLoader,
  hintOf,
  MAX_WALLET_PAGES,
  mergeByTx,
  parseWalletTrades,
  walletTradesRequest,
} from "./wallet-trades";

const WALLET = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const POOL_A = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const POOL_B = "Ar3N3F6ZNJ8gUmvYoz2Fh8n8dWyY8NV5A5Q9B7zZ3UZQ";
const AT = Date.parse("2026-12-11T10:00:00Z");
const query = { wallet: WALLET, from: unixMs(AT - 30 * 86_400_000), to: unixMs(AT) };

/** A constructed wallet trade with every documented field (no captured values). */
const trade = (hash: string, pool: string, seconds: number, anomalous = false) => ({
  id: hash,
  type: "trade",
  attributes: {
    pool_address: pool,
    pool_dex: "dex",
    block_number: 300_000_000,
    block_timestamp: new Date(AT - seconds * 1000).toISOString(),
    tx_hash: hash,
    tx_from_address: WALLET,
    kind: "buy",
    from_token_address: POOL_A,
    to_token_address: POOL_B,
    from_token_amount: "1",
    to_token_amount: "2",
    price_from_in_usd: "150.1",
    price_to_in_usd: "75.05",
    price_from_in_currency_token: "2",
    price_to_in_currency_token: "0.5",
    volume_in_usd: "150.1",
    is_anomalous: anomalous,
  },
});

describe("wallet trades", () => {
  it("asks the Analyst host for a window with anomalous trades included", () => {
    expect(routeOf("analyst", walletTradesRequest(query))).toBe(
      `GET https://pro-api.coingecko.com/api/v3/onchain/networks/solana/wallets/${WALLET}/trades` +
        "?from=2026-11-11T10%3A00&to=2026-12-11T10%3A00&per_page=300&include_anomalous=true",
    );
    expect(walletTradesRequest(query, "next").query["cursor"]).toBe("next");
  });

  it("keeps only tx hash, pool, time and the anomaly flag: price fields are dropped", () => {
    const hint = hintOf(trade("h1", POOL_A, 10, true));
    expect(hint).toEqual({
      txHash: "h1",
      pools: [POOL_A],
      blockTime: AT - 10_000,
      anomalous: true,
    });
    expect(JSON.stringify(hint)).not.toMatch(/150\.1|75\.05|usd|amount/);
    expect(hintOf(trade("", POOL_A, 1))).toBeNull();
    expect(hintOf(trade("h", "not-a-pool", 1))).toBeNull();
  });

  it("merges a multi-hop swap's trades by tx hash", () => {
    const page = parseWalletTrades({
      data: [trade("h1", POOL_A, 5), trade("h2", POOL_A, 20), trade("h1", POOL_B, 5, true)],
      meta: { next_cursor: null },
    });
    expect(page?.next).toBeNull();
    expect(mergeByTx(page?.hints ?? [])).toEqual([
      { txHash: "h1", pools: [POOL_A, POOL_B], blockTime: AT - 5_000, anomalous: true },
      { txHash: "h2", pools: [POOL_A], blockTime: AT - 20_000, anomalous: false },
    ]);
    expect(parseWalletTrades({ data: [trade("h1", POOL_A, 1), { attributes: {} }] })).toBeNull();
  });

  it("follows the cursor up to the page limit and says when it was cut short", async () => {
    const routes: Record<string, { json: unknown }> = {};
    for (let page = 0; page <= MAX_WALLET_PAGES; page += 1) {
      const cursor = page === 0 ? undefined : `c${page}`;
      routes[routeOf("analyst", walletTradesRequest(query, cursor))] = {
        json: { data: [trade(`h${page}`, POOL_A, page)], meta: { next_cursor: `c${page + 1}` } },
      };
    }
    const h = harness("analyst", routes);
    const result = await createWalletTradesLoader(h.call)(query, "report");
    expect(result.ok && result.value.complete).toBe(false);
    expect(result.ok && result.value.hints).toHaveLength(MAX_WALLET_PAGES);
    expect(h.calls).toHaveLength(MAX_WALLET_PAGES);
  });
});
