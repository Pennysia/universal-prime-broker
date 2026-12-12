import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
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
import { DEBRIDGE_ENTRY } from "./entry";
import {
  bpsToPercent,
  createDebridgeProvider,
  DEBRIDGE_BASE_URL,
  debridgeEstimationUrl,
  debridgeTransactionUrl,
} from "./provider";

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

function encodeTxHex(payer: Address, instructions: readonly Ix[]): string {
  const compiled = compileV0({
    payer,
    instructions,
    blockhash: BLOCKHASH,
    tables: [],
    keepStatic: [],
  });
  return `0x${Buffer.from(unsignedTransaction(compiled.message)).toString("hex")}`;
}

function estimationBody(out = "15200000", minOut = "15124000") {
  return {
    estimation: {
      tokenIn: { address: SOL, amount: REQUEST.amount.toString() },
      tokenOut: { address: USDC, amount: out, minAmount: minOut },
    },
  };
}

function transactionBody(txHex: string, out = "15200000", minOut = "15124000") {
  return {
    tokenIn: { address: SOL, amount: REQUEST.amount.toString() },
    tokenOut: { address: USDC, amount: out, minAmount: minOut },
    tx: { data: txHex },
  };
}

function setup(routes: Record<string, FixtureResponse | FixtureHandler>) {
  const clock = fixedClock(1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createDebridgeProvider({ clock, timers, rpc });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createDebridgeProvider", () => {
  it("quotes via chain/estimation and builds verified v0 swap from 0x-hex chain/transaction", async () => {
    expect(bpsToPercent(50)).toBe("0.5");
    expect(bpsToPercent(100)).toBe("1");
    expect(bpsToPercent(125)).toBe("1.25");

    const estUrl = `GET ${debridgeEstimationUrl(DEBRIDGE_BASE_URL, REQUEST)}`;
    const txUrl = `GET ${debridgeTransactionUrl(DEBRIDGE_BASE_URL, REQUEST, address(TAKER))}`;
    const swapIx = await makeJupiterIx(15_200_000n);
    const txHex = encodeTxHex(address(TAKER), [setComputeUnitLimit(200_000), swapIx]);

    const { provider, ctx, clock } = setup({
      [estUrl]: { json: estimationBody() },
      [txUrl]: { json: transactionBody(txHex) },
    });

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "debridge",
      out: 15_200_000n,
      providerMin: 15_124_000n,
      route: [{ venue: "deBridge DLN", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });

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
  });

  it("maps HTTP 400 to no_route and backs off on 429 rate limits", async () => {
    const estUrl = `GET ${debridgeEstimationUrl(DEBRIDGE_BASE_URL, REQUEST)}`;

    const badReq = setup({
      [estUrl]: { status: 400, json: { errorCode: 2, errorMessage: "No route" } },
    });
    expect(await badReq.provider.quote(REQUEST, badReq.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const limited = setup({
      [estUrl]: { status: 429, headers: { "retry-after": "6" }, body: "slow down" },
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

  it("refuses worse_than_shown, invalid hex, and foreign signers on build", async () => {
    const estUrl = `GET ${debridgeEstimationUrl(DEBRIDGE_BASE_URL, REQUEST)}`;
    const txUrl = `GET ${debridgeTransactionUrl(DEBRIDGE_BASE_URL, REQUEST, address(TAKER))}`;
    const cleanSwap = await makeJupiterIx(15_200_000n);

    const runBuild = async (body: Record<string, unknown>) => {
      const s = setup({
        [estUrl]: { json: estimationBody("15200000", "15124000") },
        [txUrl]: { json: body },
      });
      const q = await s.provider.quote(REQUEST, s.ctx);
      if (!q.ok) throw new Error(q.status);
      s.clock.advance(1_100);
      return s.provider.build(q.quote, TAKER, s.ctx);
    };

    // 1. Worse than shown slippage floor (floor = 15_124_000n).
    expect(
      await runBuild(
        transactionBody(encodeTxHex(address(TAKER), [cleanSwap]), "15000000", "14925000"),
      ),
    ).toEqual({ ok: false, status: "no_route" });

    // 2. Invalid hex string.
    expect(await runBuild(transactionBody("0xZZZ_NOT_HEX"))).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. Foreign signer as fee payer.
    expect(await runBuild(transactionBody(encodeTxHex(FOREIGN, [cleanSwap])))).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("exposes DEBRIDGE_ENTRY as keyless intent provider", () => {
    expect(DEBRIDGE_ENTRY.id).toBe("debridge");
    expect(DEBRIDGE_ENTRY.key).toBe("none");
    const created = DEBRIDGE_ENTRY.create(null, {
      clock: fixedClock(),
      timers: null,
      rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
    });
    expect(created.id).toBe("debridge");
    expect(created.kind).toBe("intent");
    expect(created.needsKey).toBe(false);
  });
});
