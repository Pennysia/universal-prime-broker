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
import { createRocketxProvider, ROCKETX_BASE_URL } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

const KEY: Secret = {
  reveal: () => "rocketx-test-key",
  toString: () => "***",
  toJSON: () => "***",
};

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: null,
};

async function makeJupiterTx(outAmount: bigint): Promise<string> {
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
  return Buffer.from(unsignedTransaction(compiled.message)).toString("base64");
}

function quotationUrl() {
  const u = new URL(`${ROCKETX_BASE_URL}/v1/quotation`);
  u.searchParams.set("fromToken", "undefined");
  u.searchParams.set("fromNetwork", "solana");
  u.searchParams.set("toToken", USDC);
  u.searchParams.set("toNetwork", "solana");
  u.searchParams.set("amount", "0.1");
  u.searchParams.set("slippage", "0.5");
  return u.toString();
}

function setup(routes: Record<string, FixtureResponse>) {
  const clock = fixedClock(1_700_000_000_000);
  const inner = fakeTimers(clock);
  const timers = {
    ...inner,
    setTimeout(fn: () => void, ms: number) {
      const handle = inner.setTimeout(fn, ms);
      if (ms <= 1_000) queueMicrotask(() => inner.tick(ms));
      return handle;
    },
  };
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createRocketxProvider({ key: KEY, clock, timers, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock };
}

describe("createRocketxProvider", () => {
  it("picks only on-chain DEX quotes (ignoring CEX routes) and builds a verified Solana v0 swap", async () => {
    const txB64 = await makeJupiterTx(5_760_604n);
    const quotes = [
      {
        exchangeInfo: { keyword: "CHANGENOW", title: "CHANGENOW", exchange_type: "CEX" },
        fromTokenInfo: { id: 3327, contract_address: SOL },
        toTokenInfo: { id: 3329, contract_address: USDC },
        toAmount: 9.99, // Higher CEX quote must be ignored!
      },
      {
        exchangeInfo: { keyword: "JUPITER", title: "JUPITER", exchange_type: "DEX" },
        fromTokenInfo: { id: 3327, contract_address: SOL },
        toTokenInfo: { id: 3329, contract_address: USDC },
        toAmount: 5.760604,
      },
    ];
    const { provider, ctx, calls, clock } = setup({
      [`GET ${quotationUrl()}`]: { json: { quotes } },
      [`POST ${ROCKETX_BASE_URL}/v1/swap`]: {
        json: { swap: { tx: { data: { swapTransaction: txB64 } } } },
      },
    });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.provider).toBe("rocketx");
    expect(quoted.quote.out).toBe(5_760_604n);
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("rocketx-test-key");

    clock.advance(2_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
    expect(built.parts.quotedOut).toBe(5_760_604n);
  });

  it("returns no_route when only CEX / deposit-address routes are returned", async () => {
    const { provider, ctx } = setup({
      [`GET ${quotationUrl()}`]: {
        json: {
          quotes: [
            {
              exchangeInfo: { keyword: "CHANGENOW", exchange_type: "CEX" },
              fromTokenInfo: { id: 3327, contract_address: SOL },
              toTokenInfo: { id: 3329, contract_address: USDC },
              toAmount: 5.5,
            },
          ],
        },
      },
    });
    expect(await provider.quote(REQUEST, ctx)).toEqual({ ok: false, status: "no_route" });
  });
});
