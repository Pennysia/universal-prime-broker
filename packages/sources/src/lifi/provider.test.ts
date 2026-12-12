import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Secret } from "@upb/core/model/runtime";
import { setComputeUnitLimit } from "@upb/solana/tx/builders";
import { compileV0 } from "@upb/solana/tx/compile";
import { unsignedTransaction } from "@upb/solana/tx/serialize";
import type { Ix, Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { JUPITER_PROGRAM, ROUTE_V2 } from "../jupiter/program";
import type { ProviderContext } from "../types";
import { LIFI_ENTRY } from "./entry";
import { LIFI_SOLANA_CHAIN_ID } from "./parse";
import {
  bpsToFraction,
  createLifiProvider,
  LIFI_BASE_URL,
  LIFI_INDICATIVE_TAKER,
  lifiQuoteUrl,
} from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const UNKNOWN_PROG = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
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

function makeSwapData(inAmount: bigint, outAmount: bigint): Uint8Array {
  const buf = new Uint8Array(34);
  buf.set(ROUTE_V2, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, inAmount, true);
  view.setBigUint64(16, outAmount, true);
  view.setUint16(24, 50, true);
  return buf;
}

async function makeJupiterIx(outAmount: bigint): Promise<Ix> {
  const acc = await takerAccounts(TAKER, SOL, USDC);
  if (acc === null) throw new Error("reviewed mints");
  return {
    programAddress: JUPITER_PROGRAM,
    accounts: [
      { address: acc.taker, role: "ws" },
      { address: acc.source, role: "w" },
      { address: acc.destination, role: "w" },
      { address: address(SOL), role: "r" },
      { address: address(USDC), role: "r" },
    ],
    data: makeSwapData(REQUEST.amount, outAmount),
  };
}

function encodeTx(payer: Address, instructions: readonly Ix[]): string {
  const compiled = compileV0({
    payer,
    instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: [],
  });
  return Buffer.from(unsignedTransaction(compiled.message)).toString("base64");
}

function lifiResponse(
  overrides: {
    toAmount?: string;
    toAmountMin?: string;
    txData?: string | null;
    tool?: string;
    toolName?: string;
  } = {},
) {
  return {
    type: "lifi",
    tool: overrides.tool ?? "titan",
    toolDetails: { key: overrides.tool ?? "titan", name: overrides.toolName ?? "Titan" },
    action: {
      fromChainId: LIFI_SOLANA_CHAIN_ID,
      toChainId: LIFI_SOLANA_CHAIN_ID,
      fromToken: { address: SOL },
      toToken: { address: USDC },
      fromAmount: REQUEST.amount.toString(),
    },
    estimate: {
      fromAmount: REQUEST.amount.toString(),
      toAmount: overrides.toAmount ?? "15200000",
      toAmountMin: overrides.toAmountMin ?? "15124000",
    },
    ...(overrides.txData !== undefined ? { transactionRequest: { data: overrides.txData } } : {}),
  };
}

function setup(
  routes: Record<string, FixtureResponse | FixtureHandler>,
  key: Secret | null = null,
) {
  const clock = fixedClock(1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createLifiProvider({ key, clock, timers, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createLifiProvider", () => {
  it("quotes keyless indicative swaps, sends optional x-lifi-api-key when configured, and builds verified v0 swaps", async () => {
    expect(bpsToFraction(50)).toBe("0.005");
    expect(bpsToFraction(100)).toBe("0.01");

    const quoteUrl = `GET ${lifiQuoteUrl(LIFI_BASE_URL, REQUEST, LIFI_INDICATIVE_TAKER)}`;
    const buildUrl = `GET ${lifiQuoteUrl(LIFI_BASE_URL, REQUEST, TAKER)}`;
    const swapIx = await makeJupiterIx(15_200_000n);
    const txB64 = encodeTx(address(TAKER), [setComputeUnitLimit(200_000), swapIx]);

    const { provider, ctx, calls, clock } = setup({
      [quoteUrl]: { json: lifiResponse({ tool: "dflow", toolName: "DFlow" }) },
      [buildUrl]: { json: lifiResponse({ tool: "dflow", toolName: "DFlow", txData: txB64 }) },
    });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "lifi",
      out: 15_200_000n,
      providerMin: 15_124_000n,
      route: [{ venue: "LI.FI (DFlow)", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(calls[0]?.request.headers.get("x-lifi-api-key")).toBeNull();

    clock.advance(1_100);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 15_200_000n,
      providerMin: 15_124_000n,
      lookupTables: [],
      sourceAccount: acc?.source,
      destinationAccount: acc?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);

    // Optional x-lifi-api-key header when keyed.
    const keyed = setup(
      { [quoteUrl]: { json: lifiResponse() } },
      { reveal: () => "lifi-key-123", toString: () => "***", toJSON: () => "***" },
    );
    const kq = await keyed.provider.quote(REQUEST, keyed.ctx);
    expect(kq.ok).toBe(true);
    expect(keyed.calls[0]?.request.headers.get("x-lifi-api-key")).toBe("lifi-key-123");
  });

  it("maps 404/400 to no_route and backs off on 429 rate limits", async () => {
    const quoteUrl = `GET ${lifiQuoteUrl(LIFI_BASE_URL, REQUEST, LIFI_INDICATIVE_TAKER)}`;

    const notFound = setup({
      [quoteUrl]: { status: 404, json: { message: "No available quotes" } },
    });
    expect(await notFound.provider.quote(REQUEST, notFound.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const badReq = setup({ [quoteUrl]: { status: 400, json: { message: "Unsupported token" } } });
    expect(await badReq.provider.quote(REQUEST, badReq.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const limited = setup({
      [quoteUrl]: { status: 429, headers: { "retry-after": "8" }, body: "rate limit" },
    });
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    limited.clock.advance(2_000);
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(limited.calls).toHaveLength(1);
  });

  it("refuses worse_than_shown, foreign signers, and unknown programs on build", async () => {
    const quoteUrl = `GET ${lifiQuoteUrl(LIFI_BASE_URL, REQUEST, LIFI_INDICATIVE_TAKER)}`;
    const buildUrl = `GET ${lifiQuoteUrl(LIFI_BASE_URL, REQUEST, TAKER)}`;
    const cleanSwap = await makeJupiterIx(15_200_000n);

    const runBuild = async (buildBody: Record<string, unknown>) => {
      const s = setup({
        [quoteUrl]: { json: lifiResponse({ toAmount: "15200000", toAmountMin: "15124000" }) },
        [buildUrl]: { json: buildBody },
      });
      const q = await s.provider.quote(REQUEST, s.ctx);
      if (!q.ok) throw new Error(q.status);
      s.clock.advance(1_100);
      return s.provider.build(q.quote, TAKER, s.ctx);
    };

    // 1. Worse than shown slippage floor (floor = 15_124_000n).
    const worseTx = encodeTx(address(TAKER), [cleanSwap]);
    expect(
      await runBuild(
        lifiResponse({ toAmount: "15000000", toAmountMin: "14925000", txData: worseTx }),
      ),
    ).toEqual({ ok: false, status: "no_route" });

    // 2. Foreign signer as fee payer.
    expect(await runBuild(lifiResponse({ txData: encodeTx(FOREIGN, [cleanSwap]) }))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. Unknown / unallowlisted program.
    const unknownIx: Ix = {
      programAddress: UNKNOWN_PROG,
      accounts: [{ address: address(TAKER), role: "ws" }],
      data: new Uint8Array([1, 2, 3]),
    };
    expect(await runBuild(lifiResponse({ txData: encodeTx(address(TAKER), [unknownIx]) }))).toEqual(
      { ok: false, status: "invalid_response" },
    );
  });

  it("exposes LIFI_ENTRY with optional key", () => {
    expect(LIFI_ENTRY.id).toBe("lifi");
    expect(LIFI_ENTRY.key).toBe("optional");
    const created = LIFI_ENTRY.create(null, {
      clock: fixedClock(),
      timers: null,
      rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
    });
    expect(created.id).toBe("lifi");
    expect(created.needsKey).toBe(false);
  });
});
