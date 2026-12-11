import { type Address, address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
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
import type { ProviderContext } from "../types";
import { JUPITERZ_ENTRY } from "./entry";
import { JUPITERZ_BASE_URL, JUPITERZ_FILL, JUPITERZ_PROGRAM, JUPITERZ_RULES } from "./program";
import { createJupiterzProvider, jupiterzOrderUrl } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const MAKER = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const MAKER_IN = address("3KCKozbAaF75qEU33jtzozcJ29yJuaLJTy2jFdzUY8bT");
const MAKER_OUT = address("4vieeGHPYPG2MmyPRcYjdiDmmhN3ww7hsFNap8pVN3Ey");
const FOREIGN = address("D2L6yPZ2FmmmTKPgzaMKdhu6EWZcTpLy1Vhx8uvZe7NZ");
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

function encodeFillData(inAmount: bigint, outAmount: bigint, expireSec: bigint): Uint8Array {
  const buf = new Uint8Array(32);
  buf.set(JUPITERZ_FILL, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, inAmount, true);
  view.setBigUint64(16, outAmount, true);
  view.setBigInt64(24, expireSec, true);
  return buf;
}

async function makeFillIx(
  outAmount: bigint,
  expireSec: bigint,
  overrides: { makerRole?: "r" | "w" | "ws" } = {},
): Promise<Ix> {
  const acc = await takerAccounts(TAKER, SOL, USDC);
  if (acc === null) throw new Error("reviewed mints");
  return {
    programAddress: JUPITERZ_PROGRAM,
    accounts: [
      { address: acc.taker, role: "ws" },
      { address: MAKER, role: overrides.makerRole ?? "w" },
      { address: acc.source, role: "w" },
      { address: MAKER_IN, role: "w" },
      { address: acc.destination, role: "w" },
      { address: MAKER_OUT, role: "w" },
      { address: address(SOL), role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: address(USDC), role: "r" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
    ],
    data: encodeFillData(REQUEST.amount, outAmount, expireSec),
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

function orderJson(
  outAmount: bigint,
  opts: {
    tx?: string | null;
    expireAt?: number | null;
    extra?: Record<string, unknown>;
    outEnd?: bigint;
  } = {},
) {
  return {
    requestId: "req-12345",
    quoteId: "quote-67890",
    provider: "Wintermute",
    inputMint: SOL,
    outputMint: USDC,
    orderInfo: {
      input: { startAmount: REQUEST.amount.toString(), endAmount: REQUEST.amount.toString() },
      output: {
        startAmount: outAmount.toString(),
        endAmount: (opts.outEnd ?? outAmount).toString(),
      },
    },
    ...(opts.tx !== undefined ? { transaction: opts.tx } : {}),
    ...(opts.expireAt !== undefined ? { expireAt: opts.expireAt } : {}),
    ...opts.extra,
  };
}

function setup(routes: Record<string, FixtureResponse>, nowMs = 1_700_000_000_000) {
  const clock = fixedClock(nowMs);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createJupiterzProvider({
    key: { reveal: () => "jz-test-key", toString: () => "***", toJSON: () => "***" },
    clock,
    timers,
    rpc,
    rules: JUPITERZ_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log };
}

describe("createJupiterzProvider", () => {
  it("quotes indicatively and builds a verified single-signer fill instruction", async () => {
    const nowMs = 1_700_000_000_000;
    const expireSec = Math.floor(nowMs / 1_000) + 55;
    const fillIx = await makeFillIx(15_200_000n, BigInt(expireSec));
    const tx = encodeTx(address(TAKER), [setComputeUnitLimit(200_000), fillIx]);
    const quoteUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, null).toString();
    const buildUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, address(TAKER)).toString();
    const { provider, ctx, calls, clock } = setup(
      {
        [`GET ${quoteUrl}`]: { json: orderJson(15_200_000n) },
        [`GET ${buildUrl}`]: { json: orderJson(15_200_000n, { tx, expireAt: expireSec }) },
      },
      nowMs,
    );

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "jupiterz",
      out: 15_200_000n,
      providerMin: 15_200_000n,
      fees: [],
      expiresAt: null,
      route: [{ venue: "Wintermute", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
    });
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("jz-test-key");

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 15_200_000n,
      providerMin: 15_200_000n,
      lookupTables: [],
      sourceAccount: acc?.source,
      destinationAccount: acc?.destination,
    });
    expect(built.parts.swap.programAddress).toBe(JUPITERZ_PROGRAM);
  });

  it("refuses platform fees, non-firm ranges, zero output, and malformed payloads", async () => {
    const quoteUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, null).toString();

    const withFee = setup({
      [`GET ${quoteUrl}`]: { json: orderJson(15_000_000n, { extra: { platformFeeBps: 15 } }) },
    });
    expect(await withFee.provider.quote(REQUEST, withFee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const nonFirm = setup({
      [`GET ${quoteUrl}`]: { json: orderJson(15_000_000n, { outEnd: 14_999_000n }) },
    });
    expect(await nonFirm.provider.quote(REQUEST, nonFirm.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const zeroOut = setup({
      [`GET ${quoteUrl}`]: { json: orderJson(0n) },
    });
    expect(await zeroOut.provider.quote(REQUEST, zeroOut.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const malformed = setup({ [`GET ${quoteUrl}`]: { json: { unexpected: true } } });
    expect(await malformed.provider.quote(REQUEST, malformed.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("refuses foreign signers, fee transfers, and token delegates in build transactions", async () => {
    const nowMs = 1_700_000_000_000;
    const expireSec = Math.floor(nowMs / 1_000) + 55;
    const quoteUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, null).toString();
    const buildUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, address(TAKER)).toString();
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");

    // 1. Foreign signer (sponsor/maker marked as signer).
    const twoSignerFill = await makeFillIx(15_200_000n, BigInt(expireSec), { makerRole: "ws" });
    const foreignCompiled = compileV0({
      payer: address(TAKER),
      instructions: [twoSignerFill],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    });
    const twoSigWire = new Uint8Array(1 + 128 + foreignCompiled.message.length);
    twoSigWire[0] = 2;
    twoSigWire.set(foreignCompiled.message, 129);
    const twoSignerTx = Buffer.from(twoSigWire).toString("base64");

    const s1 = setup(
      {
        [`GET ${quoteUrl}`]: { json: orderJson(15_200_000n) },
        [`GET ${buildUrl}`]: {
          json: orderJson(15_200_000n, { tx: twoSignerTx, expireAt: expireSec }),
        },
      },
      nowMs,
    );
    const q1 = await s1.provider.quote(REQUEST, s1.ctx);
    if (!q1.ok) throw new Error(q1.status);
    s1.clock.advance(1_000);
    expect(await s1.provider.build(q1.quote, TAKER, s1.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 2. Fee transfer instruction injected alongside fill.
    const fillIx = await makeFillIx(15_200_000n, BigInt(expireSec));
    const feeTransferIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: FOREIGN, role: "w" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([3, 100, 0, 0, 0, 0, 0, 0, 0]),
    };
    const feeTx = encodeTx(address(TAKER), [feeTransferIx, fillIx]);
    const s2 = setup(
      {
        [`GET ${quoteUrl}`]: { json: orderJson(15_200_000n) },
        [`GET ${buildUrl}`]: { json: orderJson(15_200_000n, { tx: feeTx, expireAt: expireSec }) },
      },
      nowMs,
    );
    const q2 = await s2.provider.quote(REQUEST, s2.ctx);
    if (!q2.ok) throw new Error(q2.status);
    s2.clock.advance(1_000);
    expect(await s2.provider.build(q2.quote, TAKER, s2.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. Token Approve (delegate) instruction injected alongside fill.
    const approveIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: FOREIGN, role: "r" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([4, 255, 255, 0, 0, 0, 0, 0, 0]),
    };
    const delegateTx = encodeTx(address(TAKER), [approveIx, fillIx]);
    const s3 = setup(
      {
        [`GET ${quoteUrl}`]: { json: orderJson(15_200_000n) },
        [`GET ${buildUrl}`]: {
          json: orderJson(15_200_000n, { tx: delegateTx, expireAt: expireSec }),
        },
      },
      nowMs,
    );
    const q3 = await s3.provider.quote(REQUEST, s3.ctx);
    if (!q3.ok) throw new Error(q3.status);
    s3.clock.advance(1_000);
    expect(await s3.provider.build(q3.quote, TAKER, s3.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 4. Foreign-owned ATA create is refused (only taker-owned ATA creates are discardable).
    const foreignAtaIx: Ix = {
      programAddress: ATA_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: FOREIGN, role: "w" },
        { address: FOREIGN, role: "r" },
        { address: address(USDC), role: "r" },
        { address: SYSTEM_PROGRAM, role: "r" },
        { address: TOKEN_PROGRAM, role: "r" },
      ],
      data: new Uint8Array([1]),
    };
    const foreignAtaTx = encodeTx(address(TAKER), [foreignAtaIx, fillIx]);
    const s4 = setup(
      {
        [`GET ${quoteUrl}`]: { json: orderJson(15_200_000n) },
        [`GET ${buildUrl}`]: {
          json: orderJson(15_200_000n, { tx: foreignAtaTx, expireAt: expireSec }),
        },
      },
      nowMs,
    );
    const q4 = await s4.provider.quote(REQUEST, s4.ctx);
    if (!q4.ok) throw new Error(q4.status);
    s4.clock.advance(1_000);
    expect(await s4.provider.build(q4.quote, TAKER, s4.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("maps HTTP 400/404, 429 with backoff, and 5xx errors properly", async () => {
    const quoteUrl = jupiterzOrderUrl(JUPITERZ_BASE_URL, REQUEST, null).toString();

    const noRoute = setup({ [`GET ${quoteUrl}`]: { status: 404, json: { error: "no maker" } } });
    expect(await noRoute.provider.quote(REQUEST, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const serverErr = setup({ [`GET ${quoteUrl}`]: { status: 503, body: "unavailable" } });
    expect(await serverErr.provider.quote(REQUEST, serverErr.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const limited = setup({
      [`GET ${quoteUrl}`]: { status: 429, headers: { "retry-after": "8" }, body: "slow down" },
    });
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    limited.clock.advance(4_000);
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(limited.calls).toHaveLength(1);
  });

  it("exposes a valid registry entry requiring an API key", () => {
    expect(JUPITERZ_ENTRY.id).toBe("jupiterz");
    expect(JUPITERZ_ENTRY.key).toBe("required");
    expect(COMPUTE_BUDGET_PROGRAM).toBeTruthy();
    expect(() =>
      JUPITERZ_ENTRY.create(null, {
        clock: fixedClock(),
        timers: null,
        rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
      }),
    ).toThrow(/api key/i);
  });
});
