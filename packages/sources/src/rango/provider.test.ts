import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { setComputeUnitLimit } from "@upb/solana/tx/builders";
import { compileV0 } from "@upb/solana/tx/compile";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Ix, Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { JUPITER_PROGRAM, ROUTE_V2 } from "../jupiter/program";
import type { ProviderContext } from "../types";
import { createRangoProvider, RANGO_BASE_URL, rangoAssetId } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const KEY: Secret = { reveal: () => "rango-test-key", toString: () => "***", toJSON: () => "***" };

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

async function makeWireBytes(outAmount: bigint): Promise<number[]> {
  const acc = await takerAccounts(TAKER, SOL, USDC);
  if (acc === null) throw new Error("reviewed mints");
  const data = new Uint8Array(34);
  data.set(ROUTE_V2, 0);
  const view = new DataView(data.buffer);
  view.setBigUint64(8, REQUEST.amount, true);
  view.setBigUint64(16, outAmount, true);
  view.setUint16(24, 50, true);
  const swap: Ix = {
    programAddress: JUPITER_PROGRAM,
    accounts: [
      { address: acc.taker, role: "ws" },
      { address: acc.source, role: "w" },
      { address: acc.destination, role: "w" },
      { address: address(SOL), role: "r" },
      { address: address(USDC), role: "r" },
    ],
    data,
  };
  const compiled = compileV0({
    payer: acc.taker as Address,
    instructions: [setComputeUnitLimit(200_000), swap],
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: [],
  });
  return [...unsignedTransaction(compiled.message)];
}

function rangoUrl(path: "/basic/quote" | "/basic/swap", taker: string | null) {
  const u = new URL(`${RANGO_BASE_URL}${path}`);
  u.searchParams.set("apiKey", "rango-test-key");
  u.searchParams.set("from", rangoAssetId(SOL) ?? "");
  u.searchParams.set("to", rangoAssetId(USDC) ?? "");
  u.searchParams.set("amount", REQUEST.amount.toString());
  u.searchParams.set("slippage", "0.5");
  if (taker !== null) {
    u.searchParams.set("fromAddress", taker);
    u.searchParams.set("toAddress", taker);
    if (path === "/basic/swap") u.searchParams.set("disableEstimate", "true");
  }
  return u.toString();
}

function setup(routes: Record<string, FixtureResponse>) {
  const clock = fixedClock(1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createRangoProvider({ key: KEY, clock, timers, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock };
}

describe("createRangoProvider", () => {
  it("quotes and builds a verified Solana v0 swap from serializedMessage bytes", async () => {
    const wire = await makeWireBytes(5_756_073n);
    const baseRoute = {
      from: { blockchain: "SOLANA", address: null },
      to: { blockchain: "SOLANA", address: USDC },
      outputAmount: "5756073",
      swapper: { id: "Titan" },
    };
    const { provider, ctx, clock } = setup({
      [`GET ${rangoUrl("/basic/quote", null)}`]: { json: { resultType: "OK", route: baseRoute } },
      [`GET ${rangoUrl("/basic/swap", TAKER)}`]: {
        json: {
          resultType: "OK",
          route: baseRoute,
          tx: { type: "SOLANA", txType: "VERSIONED", serializedMessage: wire },
        },
      },
    });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.provider).toBe("rango");
    expect(quoted.quote.out).toBe(5_756_073n);

    clock.advance(2_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
    expect(built.parts.quotedOut).toBe(5_756_073n);
  });

  it("accepts Rango DECREASE_FROM_OUTPUT fee charged in input mint within 1% cap and refuses >1%", async () => {
    const withSellFee = setup({
      [`GET ${rangoUrl("/basic/quote", null)}`]: {
        json: {
          resultType: "OK",
          route: {
            from: { blockchain: "SOLANA", address: null },
            to: { blockchain: "SOLANA", address: USDC },
            outputAmount: "5756073",
            swapper: { id: "Jupiter" },
            fee: [
              {
                expenseType: "DECREASE_FROM_OUTPUT",
                amount: "200000",
                token: { blockchain: "SOLANA", address: null },
              },
            ],
          },
        },
      },
    });
    const ok = await withSellFee.provider.quote(REQUEST, withSellFee.ctx);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.quote.fees).toHaveLength(1);
      expect(ok.quote.fees[0]?.amount).toEqual({ mint: SOL, raw: 200_000n });
      expect(ok.quote.fees[0]?.included).toBe(true);
    }

    const overCap = setup({
      [`GET ${rangoUrl("/basic/quote", null)}`]: {
        json: {
          resultType: "OK",
          route: {
            from: { blockchain: "SOLANA", address: null },
            to: { blockchain: "SOLANA", address: USDC },
            outputAmount: "5756073",
            swapper: { id: "Jupiter" },
            fee: [
              {
                expenseType: "DECREASE_FROM_OUTPUT",
                amount: "2000000",
                token: { blockchain: "SOLANA", address: null },
              },
            ],
          },
        },
      },
    });
    expect(await overCap.provider.quote(REQUEST, overCap.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("maps NO_ROUTE cleanly to no_route", async () => {
    const { provider, ctx } = setup({
      [`GET ${rangoUrl("/basic/quote", null)}`]: { json: { resultType: "NO_ROUTE", route: null } },
    });
    expect(await provider.quote(REQUEST, ctx)).toEqual({ ok: false, status: "no_route" });
  });
});
