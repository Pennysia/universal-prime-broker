import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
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
import { SUNRISE_ENTRY } from "./entry";
import { SUNRISE_BASE_URL, SUNRISE_NATIVE_SOL, SUNRISE_RULES } from "./program";
import { createSunriseProvider, sunriseQuotesUrl } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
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

function makeJupiterSwapData(inAmount: bigint, outAmount: bigint, platformFeeBps = 0): Uint8Array {
  const buf = new Uint8Array(34);
  buf.set(ROUTE_V2, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, inAmount, true);
  view.setBigUint64(16, outAmount, true);
  view.setUint16(24, 50, true);
  view.setUint16(26, platformFeeBps, true);
  view.setUint16(28, 0, true);
  view.setUint32(30, 0, true);
  return buf;
}

async function makeJupiterIx(outAmount: bigint, platformFeeBps = 0): Promise<Ix> {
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
    data: makeJupiterSwapData(REQUEST.amount, outAmount, platformFeeBps),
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

function quotesEnvelope(quotes: Record<string, unknown>[]) {
  return { success: true, data: { quotes } };
}

function atomicQuote(
  nowMs: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    quoteId: "sr-quote-001",
    routeName: "jupiter",
    fromToken: SUNRISE_NATIVE_SOL,
    toToken: USDC,
    fromAmount: REQUEST.amount.toString(),
    toAmount: "15200000",
    slippageBps: 50,
    expiresAt: new Date(nowMs + 10_000).toISOString(),
    ...overrides,
  };
}

function setup(
  routes: Record<string, FixtureResponse | FixtureHandler>,
  nowMs = 1_700_000_000_000,
) {
  const clock = fixedClock(nowMs);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createSunriseProvider({
    key: { reveal: () => "sunrise-secret-key", toString: () => "***", toJSON: () => "***" },
    clock,
    timers,
    rpc,
    rules: SUNRISE_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createSunriseProvider", () => {
  it("quotes the best atomic route (skipping rfq-fill) and builds a verified swap", async () => {
    const nowMs = 1_700_000_000_000;
    const url = `POST ${sunriseQuotesUrl(SUNRISE_BASE_URL)}`;
    const swapIx = await makeJupiterIx(15_200_000n);
    const tx = encodeTx(address(TAKER), [setComputeUnitLimit(200_000), swapIx]);
    let step = 0;
    const { provider, ctx, calls, clock } = setup(
      {
        [url]: () => ({
          json: quotesEnvelope([
            atomicQuote(nowMs, { routeName: "rfq-fill", toAmount: "16000000" }),
            atomicQuote(nowMs + 1_000, {
              routeName: "jupiter",
              toAmount: "15200000",
              ...(step++ > 0 ? { unsignedTransaction: tx } : {}),
            }),
          ]),
        }),
      },
      nowMs,
    );

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "sunrise",
      out: 15_200_000n,
      providerMin: 15_124_000n,
      fees: [],
      route: [{ venue: "Jupiter", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(calls[0]?.request.headers.get("authorization")).toBe("Bearer sunrise-secret-key");

    clock.advance(1_000);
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
  });

  it("refuses integrator fees, loose slippage, expired quotes, non-atomic-only, and malformed payloads", async () => {
    const nowMs = 1_700_000_000_000;
    const url = `POST ${sunriseQuotesUrl(SUNRISE_BASE_URL)}`;

    const withFee = setup(
      { [url]: { json: quotesEnvelope([atomicQuote(nowMs, { integratorFee: { bps: 10 } })]) } },
      nowMs,
    );
    expect(await withFee.provider.quote(REQUEST, withFee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const looseSlippage = setup(
      { [url]: { json: quotesEnvelope([atomicQuote(nowMs, { slippageBps: 100 })]) } },
      nowMs,
    );
    expect(await looseSlippage.provider.quote(REQUEST, looseSlippage.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const expired = setup(
      {
        [url]: {
          json: quotesEnvelope([
            atomicQuote(nowMs, { expiresAt: new Date(nowMs - 1_000).toISOString() }),
          ]),
        },
      },
      nowMs,
    );
    expect(await expired.provider.quote(REQUEST, expired.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const rfqOnly = setup(
      { [url]: { json: quotesEnvelope([atomicQuote(nowMs, { routeName: "rfq-fill" })]) } },
      nowMs,
    );
    expect(await rfqOnly.provider.quote(REQUEST, rfqOnly.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const malformed = setup({ [url]: { json: { success: false } } }, nowMs);
    expect(await malformed.provider.quote(REQUEST, malformed.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("refuses foreign signers, fee transfers, and delegates in build transactions", async () => {
    const nowMs = 1_700_000_000_000;
    const url = `POST ${sunriseQuotesUrl(SUNRISE_BASE_URL)}`;
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");
    const cleanSwap = await makeJupiterIx(15_200_000n);

    const runBuild = async (tx: string) => {
      let step = 0;
      const s = setup(
        {
          [url]: () => ({
            json: quotesEnvelope([
              atomicQuote(nowMs + 1_000, step++ === 0 ? {} : { unsignedTransaction: tx }),
            ]),
          }),
        },
        nowMs,
      );
      const q = await s.provider.quote(REQUEST, s.ctx);
      if (!q.ok) throw new Error(q.status);
      s.clock.advance(1_000);
      return s.provider.build(q.quote, TAKER, s.ctx);
    };

    // 1. Foreign sponsor/signer as fee payer.
    expect(await runBuild(encodeTx(FOREIGN, [cleanSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 2. SPL Token delegate (Approve) injected alongside swap.
    const approveIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: FOREIGN, role: "r" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([4, 100, 0, 0, 0, 0, 0, 0, 0]),
    };
    expect(await runBuild(encodeTx(address(TAKER), [approveIx, cleanSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. Embedded router platform fee.
    const feeSwap = await makeJupiterIx(15_200_000n, 20);
    expect(await runBuild(encodeTx(address(TAKER), [feeSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("maps HTTP 400/403 codes, 429 with backoff, and 5xx errors", async () => {
    const url = `POST ${sunriseQuotesUrl(SUNRISE_BASE_URL)}`;

    const halted = setup({
      [url]: { status: 403, json: { error: { code: "trading_halted" } } },
    });
    expect(await halted.provider.quote(REQUEST, halted.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const badAuth = setup({ [url]: { status: 403, json: { error: { code: "forbidden" } } } });
    expect(await badAuth.provider.quote(REQUEST, badAuth.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const serverErr = setup({ [url]: { status: 503, body: "overloaded" } });
    expect(await serverErr.provider.quote(REQUEST, serverErr.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const limited = setup({
      [url]: { status: 429, headers: { "retry-after": "7" }, body: "rate limit" },
    });
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    limited.clock.advance(3_000);
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(limited.calls).toHaveLength(1);
  });

  it("exposes SUNRISE_ENTRY requiring an API key", () => {
    expect(SUNRISE_ENTRY.id).toBe("sunrise");
    expect(SUNRISE_ENTRY.key).toBe("required");
    expect(() =>
      SUNRISE_ENTRY.create(null, {
        clock: fixedClock(),
        timers: null,
        rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
      }),
    ).toThrow(/api key/i);
  });
});
