import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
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
import { DELORA_ENTRY } from "./entry";
import { DELORA_BASE_URL, DELORA_RULES, DELORA_SOLANA_CHAIN_ID } from "./program";
import { createDeloraProvider, deloraQuoteUrl } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const PROJECT = "upb-solana";
const BLOCKHASH = "11111111111111111111111111111111";

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function makeJupiterSwapData(
  inAmount: bigint,
  outAmount: bigint,
  slippageBps: number,
  platformFeeBps = 0,
): Uint8Array {
  const buf = new Uint8Array(34);
  buf.set(ROUTE_V2, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, inAmount, true);
  view.setBigUint64(16, outAmount, true);
  view.setUint16(24, slippageBps, true);
  view.setUint16(26, platformFeeBps, true);
  view.setUint16(28, 0, true);
  view.setUint32(30, 0, true);
  return buf;
}

async function makeRouterSwapIx(outAmount: bigint, platformFeeBps = 0): Promise<Ix> {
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
    data: makeJupiterSwapData(REQUEST.amount, outAmount, REQUEST.slippageBps, platformFeeBps),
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

function quoteJson(
  tx: string,
  overrides: {
    adapter?: string;
    inputAmount?: bigint;
    outputAmount?: bigint;
    minOutputAmount?: bigint;
    extra?: Record<string, unknown>;
  } = {},
) {
  return {
    adapter: overrides.adapter ?? "JUPITER",
    executionRoute: {
      originChainId: DELORA_SOLANA_CHAIN_ID,
      destinationChainId: DELORA_SOLANA_CHAIN_ID,
      originCurrency: SOL,
      destinationCurrency: USDC,
    },
    inputAmount: (overrides.inputAmount ?? REQUEST.amount).toString(),
    outputAmount: (overrides.outputAmount ?? 15_000_000n).toString(),
    minOutputAmount: (overrides.minOutputAmount ?? 14_925_000n).toString(),
    calldata: { data: tx },
    ...overrides.extra,
  };
}

function setup(routes: Record<string, FixtureResponse>) {
  const clock = fixedClock();
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createDeloraProvider({
    key: { reveal: () => "delora-test-key", toString: () => "***", toJSON: () => "***" },
    projectId: PROJECT,
    clock,
    timers,
    rpc,
    rules: DELORA_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createDeloraProvider", () => {
  it("quotes and builds a verified router swap instruction with key and integrator", async () => {
    const swapIx = await makeRouterSwapIx(15_000_000n);
    const tx = encodeTx(address(TAKER), [setComputeUnitLimit(200_000), swapIx]);
    const url = deloraQuoteUrl(DELORA_BASE_URL, REQUEST, address(TAKER), PROJECT).toString();
    const { provider, ctx, calls, clock } = setup({ [`GET ${url}`]: { json: quoteJson(tx) } });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "delora",
      out: 15_000_000n,
      providerMin: 14_925_000n,
      fees: [],
      route: [{ venue: "Jupiter", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("delora-test-key");
    expect(new URL(url).searchParams.get("integrator")).toBe(PROJECT);

    clock.advance(400);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 15_000_000n,
      providerMin: 14_925_000n,
      lookupTables: [],
      sourceAccount: acc?.source,
      destinationAccount: acc?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
  });

  it("refuses input fee skim, JSON platform fees, unreviewed adapters, and malformed payloads", async () => {
    const url = deloraQuoteUrl(DELORA_BASE_URL, REQUEST, address(TAKER), PROJECT).toString();

    const skimmed = setup({
      [`GET ${url}`]: { json: quoteJson("AA==", { inputAmount: 99_850_000n }) },
    });
    expect(await skimmed.provider.quote(REQUEST, skimmed.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const jsonFee = setup({
      [`GET ${url}`]: { json: quoteJson("AA==", { extra: { feeBps: 15 } }) },
    });
    expect(await jsonFee.provider.quote(REQUEST, jsonFee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const unreviewed = setup({
      [`GET ${url}`]: { json: quoteJson("AA==", { adapter: "RELAY" }) },
    });
    expect(await unreviewed.provider.quote(REQUEST, unreviewed.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const malformed = setup({ [`GET ${url}`]: { json: { bad: 1 } } });
    expect(await malformed.provider.quote(REQUEST, malformed.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("refuses foreign signers, fee transfers, delegates, and embedded router platform fees at build", async () => {
    const url = deloraQuoteUrl(DELORA_BASE_URL, REQUEST, address(TAKER), PROJECT).toString();
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");
    const cleanSwap = await makeRouterSwapIx(15_000_000n);
    const cleanTx = encodeTx(address(TAKER), [cleanSwap]);

    const runBuildWithTx = async (buildTx: string) => {
      let step = 0;
      const clock = fixedClock();
      const timers = fakeTimers(clock);
      const log = captureLog();
      const { fetch } = fixtureFetch({
        [`GET ${url}`]: () => ({ json: quoteJson(step++ === 0 ? cleanTx : buildTx) }),
      });
      const provider = createDeloraProvider({
        key: { reveal: () => "delora-test-key", toString: () => "***", toJSON: () => "***" },
        projectId: PROJECT,
        clock,
        timers,
        rpc: { getMultipleAccounts: async () => [] },
        rules: DELORA_RULES,
      });
      const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
      const q = await provider.quote(REQUEST, ctx);
      if (!q.ok) throw new Error(q.status);
      clock.advance(400);
      return provider.build(q.quote, TAKER, ctx);
    };

    // 1. Foreign fee payer / signer.
    const foreignPayerTx = encodeTx(FOREIGN, [cleanSwap]);
    expect(await runBuildWithTx(foreignPayerTx)).toEqual({ ok: false, status: "invalid_response" });

    // 2. SPL Token fee transfer injected alongside router swap.
    const feeTransfer: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: FOREIGN, role: "w" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([3, 150, 0, 0, 0, 0, 0, 0, 0]),
    };
    expect(await runBuildWithTx(encodeTx(address(TAKER), [feeTransfer, cleanSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. System SOL transfer (fee) injected alongside router swap.
    const solFee: Ix = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: FOREIGN, role: "w" },
      ],
      data: new Uint8Array([2, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0]),
    };
    expect(await runBuildWithTx(encodeTx(address(TAKER), [solFee, cleanSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 4. Embedded platformFeeBps > 0 in Jupiter route_v2 data.
    const feeSwap = await makeRouterSwapIx(15_000_000n, 15);
    expect(await runBuildWithTx(encodeTx(address(TAKER), [feeSwap]))).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("maps HTTP 422, 429 with backoff, and 5xx errors", async () => {
    const url = deloraQuoteUrl(DELORA_BASE_URL, REQUEST, address(TAKER), PROJECT).toString();

    const noRoute = setup({ [`GET ${url}`]: { status: 422, json: { error: "no route" } } });
    expect(await noRoute.provider.quote(REQUEST, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const down = setup({ [`GET ${url}`]: { status: 500, body: "internal error" } });
    expect(await down.provider.quote(REQUEST, down.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const limited = setup({
      [`GET ${url}`]: { status: 429, headers: { "retry-after": "6" }, body: "rate limit" },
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

  it("exposes DELORA_ENTRY requiring both key and project parts", () => {
    expect(DELORA_ENTRY.id).toBe("delora");
    expect(DELORA_ENTRY.key).toBe("required");
    expect(DELORA_ENTRY.parts).toEqual(["project"]);
    expect(() =>
      DELORA_ENTRY.create(
        {
          key: { reveal: () => "k", toString: () => "***", toJSON: () => "***" },
          secret: null,
          passphrase: null,
          project: null,
        },
        {
          clock: fixedClock(),
          timers: null,
          rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
        },
      ),
    ).toThrow(/projectId/i);
  });
});
