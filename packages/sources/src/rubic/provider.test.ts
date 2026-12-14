import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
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
import { createRubicProvider, RUBIC_BASE_URL } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";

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

function rubicQuoteJson(overrides: { out?: string; percentFee?: number; fixedFee?: string } = {}) {
  return {
    id: "rubic-quote-1",
    swapType: "on-chain",
    providerType: "JUPITER",
    tokens: {
      from: { address: SOL, blockchain: "SOLANA" },
      to: { address: USDC, blockchain: "SOLANA" },
    },
    estimate: {
      destinationTokenAmount: overrides.out ?? "5.757113",
    },
    fees: {
      gasTokenFees: {
        protocol: { fixedAmount: overrides.fixedFee ?? "0" },
        provider: { fixedAmount: "0" },
      },
      percentFees: { percent: overrides.percentFee ?? 0, token: null },
    },
  };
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
  const provider = createRubicProvider({ clock, timers, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock };
}

describe("createRubicProvider", () => {
  it("quotes and builds a verified atomic Solana v0 swap with zero fees", async () => {
    const txB64 = await makeJupiterTx(5_757_113n);
    const { provider, ctx, clock } = setup({
      [`POST ${RUBIC_BASE_URL}/api/routes/quoteBest`]: { json: rubicQuoteJson() },
      [`POST ${RUBIC_BASE_URL}/api/routes/swap`]: { json: { transaction: { data: txB64 } } },
    });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote.provider).toBe("rubic");
    expect(quoted.quote.out).toBe(5_757_113n);

    clock.advance(2_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
    expect(built.parts.quotedOut).toBe(5_757_113n);
  });

  it("reports bounded Rubic percent fee <= 1.00% and refuses fees > 1.00% or fixed SOL surcharges", async () => {
    const withBoundedPct = setup({
      [`POST ${RUBIC_BASE_URL}/api/routes/quoteBest`]: {
        json: rubicQuoteJson({ percentFee: 0.2 }),
      },
    });
    const ok = await withBoundedPct.provider.quote(REQUEST, withBoundedPct.ctx);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.quote.fees).toHaveLength(1);
      expect(ok.quote.fees[0]?.amount.raw).toBe(200_000n);
      expect(ok.quote.fees[0]?.included).toBe(true);
    }

    const withOverCap = setup({
      [`POST ${RUBIC_BASE_URL}/api/routes/quoteBest`]: {
        json: rubicQuoteJson({ percentFee: 1.5 }),
      },
    });
    expect(await withOverCap.provider.quote(REQUEST, withOverCap.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const withFixed = setup({
      [`POST ${RUBIC_BASE_URL}/api/routes/quoteBest`]: {
        json: rubicQuoteJson({ fixedFee: "0.01" }),
      },
    });
    expect(await withFixed.provider.quote(REQUEST, withFixed.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });
});
