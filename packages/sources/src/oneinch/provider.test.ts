import { address, getBase58Decoder } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import type { Rpc } from "@upb/solana/types";
import { fixedClock } from "@upb/testkit/clock";
import { type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { associatedTokenAddress, takerAccounts } from "../accounts";
import type { ProviderContext } from "../types";
import { ONEINCH_ENTRY } from "./entry";
import {
  deriveFusionEscrow,
  FUSION_CREATE,
  FUSION_PROGRAM,
  type FusionOrder,
  fusionOrderHash,
  ONEINCH_BASE_URL,
  ONEINCH_PACE,
  ONEINCH_RULES,
} from "./program";
import { createOneinchProvider, oneinchBuildUrl, oneinchQuoteUrl } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("FGETo8T8wMcN2wCjav8VK6eh3dLk63evNDPxzLSJra8B");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const QUOTE_ID = "1inch-quote-abcdef1234";
const b58 = getBase58Decoder();

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

function encodeOrderBytes(o: FusionOrder): Uint8Array {
  const buf = new Uint8Array(65 + 4 * o.points.length);
  const v = new DataView(buf.buffer);
  let i = 0;
  v.setUint32(i, o.id, true);
  i += 4;
  v.setBigUint64(i, o.srcAmount, true);
  i += 8;
  v.setBigUint64(i, o.minDstAmount, true);
  i += 8;
  v.setBigUint64(i, o.estimatedDstAmount, true);
  i += 8;
  v.setUint32(i, o.expirationTime, true);
  i += 4;
  v.setUint8(i, o.srcAssetIsNative ? 1 : 0);
  i += 1;
  v.setUint8(i, o.dstAssetIsNative ? 1 : 0);
  i += 1;
  v.setUint16(i, o.protocolFee, true);
  i += 2;
  v.setUint16(i, o.integratorFee, true);
  i += 2;
  v.setUint8(i, o.surplusPercentage);
  i += 1;
  v.setBigUint64(i, o.maxCancellationPremium, true);
  i += 8;
  v.setUint32(i, o.auctionStart, true);
  i += 4;
  v.setUint32(i, o.auctionDuration, true);
  i += 4;
  v.setUint16(i, o.initialRateBump, true);
  i += 2;
  v.setUint32(i, o.points.length, true);
  i += 4;
  for (const pt of o.points) {
    v.setUint16(i, pt.rateBump, true);
    i += 2;
    v.setUint16(i, pt.timeDelta, true);
    i += 2;
  }
  v.setUint32(i, o.cancellationAuctionDuration, true);
  return buf;
}

async function makeBuildJson(
  nowSec: number,
  overrides: {
    order?: Partial<FusionOrder>;
    extraIx?: Record<string, unknown>;
    foreignSigner?: boolean;
  } = {},
) {
  const acc = await takerAccounts(TAKER, SOL, USDC);
  if (acc === null) throw new Error("reviewed mints");
  const order: FusionOrder = {
    id: 42,
    srcAmount: REQUEST.amount,
    minDstAmount: 14_950_000n,
    estimatedDstAmount: 15_000_000n,
    expirationTime: nowSec + 300,
    srcAssetIsNative: false,
    dstAssetIsNative: false,
    protocolFee: 0,
    integratorFee: 0,
    surplusPercentage: 0,
    maxCancellationPremium: 1n,
    auctionStart: nowSec + 10,
    auctionDuration: 180,
    initialRateBump: 334,
    points: [],
    cancellationAuctionDuration: 60,
    ...overrides.order,
  };
  const orderBytes = encodeOrderBytes(order);
  const hash = fusionOrderHash(orderBytes, null, null, address(SOL), address(USDC), acc.taker);
  const escrow = await deriveFusionEscrow(acc.taker, hash);
  const escrowAta = await associatedTokenAddress(escrow, SOL, TOKEN_PROGRAM);
  const ixData = new Uint8Array(8 + orderBytes.length);
  ixData.set(FUSION_CREATE, 0);
  ixData.set(orderBytes, 8);
  const createIx = {
    programId: FUSION_PROGRAM,
    accounts: [
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: escrow, isSigner: false, isWritable: true },
      { pubkey: SOL, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: escrowAta, isSigner: false, isWritable: true },
      { pubkey: acc.taker, isSigner: true, isWritable: true },
      { pubkey: acc.source, isSigner: false, isWritable: true },
      { pubkey: USDC, isSigner: false, isWritable: false },
      { pubkey: acc.taker, isSigner: overrides.foreignSigner ?? false, isWritable: false },
      { pubkey: ATA_PROGRAM, isSigner: false, isWritable: false },
      {
        pubkey: overrides.foreignSigner ? FOREIGN : FUSION_PROGRAM,
        isSigner: overrides.foreignSigner ?? false,
        isWritable: false,
      },
      { pubkey: FUSION_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: b58.decode(ixData),
  };
  const cbIx = {
    programId: COMPUTE_BUDGET_PROGRAM,
    accounts: [],
    data: b58.decode(new Uint8Array([2, 64, 13, 3, 0])),
  };
  return {
    orderHash: b58.decode(hash),
    transaction: {
      instructions: overrides.extraIx ? [cbIx, overrides.extraIx, createIx] : [cbIx, createIx],
    },
  };
}

function quoteJson(extra: Record<string, unknown> = {}) {
  return {
    quoteId: QUOTE_ID,
    srcAmount: REQUEST.amount.toString(),
    dstAmount: "15000000",
    priceImpactPercent: 0.12,
    presets: {
      fast: {
        startAuctionIn: 10,
        auctionDuration: 180,
        auctionStartAmount: "15000000",
        auctionEndAmount: "14950000",
      },
    },
    fee: { protocolFeeBps: 0, integratorFeeBps: 0 },
    ...extra,
  };
}

function setup(routes: Record<string, FixtureResponse>, nowMs = 1_700_000_000_000) {
  const clock = fixedClock(nowMs);
  const inner = fakeTimers(clock);
  const timers = {
    ...inner,
    setTimeout(fn: () => void, ms: number) {
      const handle = inner.setTimeout(fn, ms);
      if (ms === ONEINCH_PACE.intervalMs) queueMicrotask(() => inner.tick(ms));
      return handle;
    },
  };
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const provider = createOneinchProvider({
    key: { reveal: () => "1inch-secret-key", toString: () => "***", toJSON: () => "***" },
    clock,
    timers,
    rules: ONEINCH_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, timers: inner, log };
}

describe("createOneinchProvider", () => {
  it("quotes and builds a verified Fusion create instruction with Bearer auth", async () => {
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1_000);
    const qUrl = oneinchQuoteUrl(ONEINCH_BASE_URL, REQUEST, address(TAKER)).toString();
    const bUrl = oneinchBuildUrl(ONEINCH_BASE_URL, QUOTE_ID).toString();
    const { provider, ctx, calls, clock } = setup(
      {
        [`GET ${qUrl}`]: { json: quoteJson() },
        [`POST ${bUrl}`]: { json: await makeBuildJson(nowSec + 2) },
      },
      nowMs,
    );

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "oneinch",
      out: 15_000_000n,
      providerMin: 14_950_000n,
      fees: [],
      providerImpactPct: 0.12,
    });
    expect(calls[0]?.request.headers.get("authorization")).toBe("Bearer 1inch-secret-key");

    clock.advance(1_000);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const acc = await takerAccounts(TAKER, SOL, USDC);
    expect(built.parts).toMatchObject({
      quotedOut: 15_000_000n,
      providerMin: 14_950_000n,
      lookupTables: [],
      sourceAccount: acc?.source,
      destinationAccount: acc?.destination,
      settlement: {
        kind: "escrow",
        expirationTimeSec: nowSec + 2 + 300,
        dstAssetIsNative: false,
      },
    });
    expect(built.parts.settlement?.escrowAccount).toBeTruthy();
    expect(built.parts.settlement?.escrowSourceAta).toBeTruthy();
    expect(built.parts.settlement?.orderHash).toBeTruthy();
    expect(built.parts.swap.programAddress).toBe(FUSION_PROGRAM);
  });

  it("answers needs_wallet when taker is null without making HTTP calls", async () => {
    const { provider, ctx, calls } = setup({});
    expect(await provider.quote({ ...REQUEST, taker: null }, ctx)).toEqual({
      ok: false,
      status: "needs_wallet",
    });
    expect(calls).toHaveLength(0);
  });

  it("refuses protocol/integrator platform fees and malformed payloads", async () => {
    const qUrl = oneinchQuoteUrl(ONEINCH_BASE_URL, REQUEST, address(TAKER)).toString();

    // Native Fusion protocol fee <= 100 bps (1.00%) is already netted into dstAmount and allowed;
    // excessive protocol fees (> 100 bps) and any integrator fee (> 0) are refused.
    const withSmallProtoFee = setup({
      [`GET ${qUrl}`]: { json: quoteJson({ fee: { protocolFeeBps: 10, integratorFeeBps: 0 } }) },
    });
    expect((await withSmallProtoFee.provider.quote(REQUEST, withSmallProtoFee.ctx)).ok).toBe(true);

    const withHighProtoFee = setup({
      [`GET ${qUrl}`]: { json: quoteJson({ fee: { protocolFeeBps: 101, integratorFeeBps: 0 } }) },
    });
    expect(await withHighProtoFee.provider.quote(REQUEST, withHighProtoFee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const withIntegFee = setup({
      [`GET ${qUrl}`]: { json: quoteJson({ fee: { protocolFeeBps: 0, integratorFeeBps: 5 } }) },
    });
    expect(await withIntegFee.provider.quote(REQUEST, withIntegFee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    const badJson = setup({ [`GET ${qUrl}`]: { json: { quoteId: "short" } } });
    expect(await badJson.provider.quote(REQUEST, badJson.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("refuses foreign signers, on-chain fees, and unexpected instructions at build", async () => {
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1_000);
    const qUrl = oneinchQuoteUrl(ONEINCH_BASE_URL, REQUEST, address(TAKER)).toString();
    const bUrl = oneinchBuildUrl(ONEINCH_BASE_URL, QUOTE_ID).toString();

    const runBuild = async (buildJson: unknown) => {
      const s = setup(
        {
          [`GET ${qUrl}`]: { json: quoteJson() },
          [`POST ${bUrl}`]: { json: buildJson },
        },
        nowMs,
      );
      const q = await s.provider.quote(REQUEST, s.ctx);
      if (!q.ok) throw new Error(q.status);
      s.clock.advance(1_000);
      return s.provider.build(q.quote, TAKER, s.ctx);
    };

    expect(await runBuild(await makeBuildJson(nowSec + 2, { foreignSigner: true }))).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(
      await runBuild(await makeBuildJson(nowSec + 2, { order: { protocolFee: 100 } })),
    ).toEqual({
      ok: false,
      status: "invalid_response",
    });
    expect(
      await runBuild(
        await makeBuildJson(nowSec + 2, {
          extraIx: {
            programId: ATA_PROGRAM,
            accounts: [
              { pubkey: TAKER, isSigner: true, isWritable: true },
              { pubkey: FOREIGN, isSigner: false, isWritable: true },
              { pubkey: FOREIGN, isSigner: false, isWritable: false },
            ],
            data: b58.decode(new Uint8Array([1])),
          },
        }),
      ),
    ).toEqual({ ok: false, status: "invalid_response" });
  });

  it("maps HTTP 400, 429 with backoff, and 5xx responses", async () => {
    const qUrl = oneinchQuoteUrl(ONEINCH_BASE_URL, REQUEST, address(TAKER)).toString();

    const noRoute = setup({
      [`GET ${qUrl}`]: { status: 400, json: { description: "no liquidity" } },
    });
    expect(await noRoute.provider.quote(REQUEST, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const down = setup({ [`GET ${qUrl}`]: { status: 502, body: "bad gateway" } });
    expect(await down.provider.quote(REQUEST, down.ctx)).toEqual({
      ok: false,
      status: "unavailable",
    });

    const limited = setup({
      [`GET ${qUrl}`]: { status: 429, headers: { "retry-after": "5" }, body: "rate limit" },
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

  it("exposes ONEINCH_ENTRY requiring an API key", () => {
    expect(ONEINCH_ENTRY.id).toBe("oneinch");
    expect(ONEINCH_ENTRY.key).toBe("required");
    expect(() =>
      ONEINCH_ENTRY.create(null, {
        clock: fixedClock(),
        timers: null,
        rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
      }),
    ).toThrow(/api key/i);
  });
});
