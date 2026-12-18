import { unixMs } from "@upb/core/model/amount";
import { base58Encode } from "@upb/core/model/base58";
import { fixedClock } from "@upb/testkit/clock";
import { testKeypair } from "@upb/testkit/keys";
import { captureLog } from "@upb/testkit/log";
import { describe, expect, it } from "vitest";
import { ordersToKoinlyCsv } from "./csv";
import { createWatchlistRoutes, WatchlistStore, watchlistSignMessage } from "./watchlist";

const WALLET = testKeypair(95);
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("Koinly Tax CSV & Cross-Device Watchlist Sync", () => {
  it("verifies Ed25519 wallet signatures on PUT and returns synced watchlist on GET", async () => {
    const clock = fixedClock(unixMs(1_700_000_000_000));
    const store = new WatchlistStore();
    const [getRoute, putRoute] = createWatchlistRoutes({ store, clock });
    if (getRoute === undefined || putRoute === undefined) throw new Error("missing routes");
    const mints = [SOL, USDC];
    const ts = Number(clock.now());
    const msg = new TextEncoder().encode(watchlistSignMessage(WALLET.wallet, ts, mints));
    const sig = base58Encode(await WALLET.sign(msg));

    const badRes = await putRoute.handler({
      req: new Request(`http://test/api/v1/account/watchlist/${WALLET.wallet}`, { method: "POST" }),
      params: { wallet: WALLET.wallet },
      query: undefined,
      body: { mints, timestampMs: ts, signature: "1".repeat(88) },
      now: clock.now(),
      signal: new AbortController().signal,
      client: "127.0.0.1",
      log: captureLog(),
    });
    expect(badRes.status).toBe(400);

    const okRes = await putRoute.handler({
      req: new Request(`http://test/api/v1/account/watchlist/${WALLET.wallet}`, { method: "POST" }),
      params: { wallet: WALLET.wallet },
      query: undefined,
      body: { mints, timestampMs: ts, signature: sig },
      now: clock.now(),
      signal: new AbortController().signal,
      client: "127.0.0.1",
      log: captureLog(),
    });
    expect(okRes.status).toBe(200);

    const getRes = await getRoute.handler({
      req: new Request(`http://test/api/v1/account/watchlist/${WALLET.wallet}`),
      params: { wallet: WALLET.wallet },
      query: undefined,
      body: undefined,
      now: clock.now(),
      signal: new AbortController().signal,
      client: "127.0.0.1",
      log: captureLog(),
    });
    const body = (await getRes.json()) as { mints: string[] };
    expect(body.mints).toEqual([SOL, USDC]);
  });

  it("exports only landed orders in Koinly Universal CSV format with exact decimal amounts", () => {
    const csv = ordersToKoinlyCsv([
      {
        orderId: "ord_1",
        state: "landed",
        taker: WALLET.wallet,
        provider: "jupiter",
        terms: {
          sell: { mint: USDC as never, raw: 100_000_000n as never },
          expectedOut: { mint: SOL as never, raw: 1_500_000_000n as never },
          minOut: { mint: SOL as never, raw: 1_490_000_000n as never },
        },
        signature: "5TestTxSig",
        failure: null,
        createdAt: unixMs(1_700_000_000_000),
        submittedAt: unixMs(1_700_000_001_000),
        settledAt: unixMs(1_700_000_005_000),
        receipt: {
          row: {
            stages: { landed: 1_520_000_000n },
            fees: [
              {
                kind: "network",
                amount: {
                  mint: SOL as never,
                  raw: 5_000n as never,
                },
                basis: "exact",
                payer: "wallet",
              },
            ],
          },
        } as never,
      } as never,
      {
        orderId: "ord_2",
        state: "failed",
        taker: WALLET.wallet,
        provider: "jupiter",
        terms: {
          sell: { mint: USDC as never, raw: 50_000_000n as never },
          expectedOut: { mint: SOL as never, raw: 750_000_000n as never },
          minOut: { mint: SOL as never, raw: 740_000_000n as never },
        },
        signature: null,
        failure: "expired",
        createdAt: unixMs(1_700_000_010_000),
        submittedAt: null,
        settledAt: null,
        receipt: null,
      } as never,
    ]);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("Sent Amount,Sent Currency,Received Amount,Received Currency");
    expect(lines[1]).toContain("100,USDC,1.52,SOL,0.000005,SOL");
    expect(lines[1]).toContain("5TestTxSig");
  });
});
