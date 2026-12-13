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
import { type FixtureHandler, type FixtureResponse, fixtureFetch } from "@upb/testkit/fetch";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { JUPITER_PROGRAM, ROUTE_V2 } from "../jupiter/program";
import type { ProviderContext } from "../types";
import { ATOMIC_ROUTER_RULES } from "../v0-extract";
import { RELAY_ENTRY } from "./entry";
import {
  parseRelayIxData,
  RELAY_BASE_URL,
  RELAY_INDICATIVE_USER,
  RELAY_NATIVE_SOL,
  RELAY_SOLANA_CHAIN_ID,
} from "./parse";
import { createRelayProvider, RELAY_KEYLESS_PACE, relayQuoteUrl } from "./provider";

const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const FOREIGN = address("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
const ALT_ADDR = address("Hm9fUgcn7qwDaiNTFiGh6pNtVATgnaRcmK6Bbx6EMZfP");
const UNKNOWN_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BLOCKHASH = "11111111111111111111111111111111";
const QUOTE_URL = `POST ${relayQuoteUrl(RELAY_BASE_URL)}`;

const REQUEST: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw(1_000_000_000n),
  slippageBps: 50,
  taker: null,
};

function makeJupiterData(inAmount: bigint, outAmount: bigint): Uint8Array {
  const buf = new Uint8Array(34);
  buf.set(ROUTE_V2, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(8, inAmount, true);
  view.setBigUint64(16, outAmount, true);
  view.setUint16(24, 50, true);
  return buf;
}

function toRelayIx(ix: Ix, encoding: "hex" | "0xhex" | "base64" = "hex"): Record<string, unknown> {
  const data =
    encoding === "base64"
      ? Buffer.from(ix.data).toString("base64")
      : encoding === "0xhex"
        ? `0x${Buffer.from(ix.data).toString("hex")}`
        : Buffer.from(ix.data).toString("hex");
  return {
    programId: ix.programAddress,
    keys: ix.accounts.map((a) => ({
      pubkey: a.address,
      isSigner: a.role.endsWith("s"),
      isWritable: a.role.startsWith("w"),
    })),
    data,
  };
}

async function makeJupiterIx(outAmount: bigint, signerOverride?: Address): Promise<Ix> {
  const acc = await takerAccounts(TAKER, SOL, USDC);
  if (acc === null) throw new Error("reviewed mints");
  return {
    programAddress: JUPITER_PROGRAM,
    accounts: [
      { address: signerOverride ?? acc.taker, role: "ws" },
      { address: acc.source, role: "w" },
      { address: acc.destination, role: "w" },
      { address: address(SOL), role: "r" },
      { address: address(USDC), role: "r" },
    ],
    data: makeJupiterData(REQUEST.amount, outAmount),
  };
}

function relayResponse(
  overrides: {
    out?: string;
    minOut?: string;
    inAmount?: string;
    instructions?: Record<string, unknown>[];
    transaction?: string;
    alts?: string[];
    appFee?: string;
  } = {},
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (overrides.instructions !== undefined) data["instructions"] = overrides.instructions;
  if (overrides.transaction !== undefined) data["transaction"] = overrides.transaction;
  if (overrides.alts !== undefined) data["addressLookupTableAddresses"] = overrides.alts;
  return {
    requestId: "0x1797113391ace832f3c7a8eed48d911338363481612d327abb053034b1f27793",
    details: {
      operation: "swap",
      currencyIn: {
        amount: overrides.inAmount ?? REQUEST.amount.toString(),
        currency: { address: RELAY_NATIVE_SOL },
      },
      currencyOut: {
        amount: overrides.out ?? "57520870",
        minimumAmount: overrides.minOut ?? "57233266",
        currency: { address: USDC },
      },
    },
    fees: {
      app: { amount: overrides.appFee ?? "0" },
    },
    steps: [{ id: "swap", kind: "transaction", items: [{ data }] }],
  };
}

function setup(
  routes: Record<string, FixtureResponse | FixtureHandler>,
  opts: { withKey?: boolean; nowMs?: number } = {},
) {
  const clock = fixedClock(opts.nowMs ?? 1_700_000_000_000);
  const timers = fakeTimers(clock);
  const log = captureLog();
  const { fetch, calls } = fixtureFetch(routes);
  const rpc: Pick<Rpc, "getMultipleAccounts"> = { getMultipleAccounts: async () => [] };
  const provider = createRelayProvider({
    key: opts.withKey
      ? { reveal: () => "relay-secret-key", toString: () => "***", toJSON: () => "***" }
      : null,
    clock,
    timers,
    rpc,
    rules: ATOMIC_ROUTER_RULES,
  });
  const ctx: ProviderContext = { fetch, clock, log, signal: new AbortController().signal };
  return { provider, ctx, calls, clock, log, timers };
}

describe("parseRelayIxData", () => {
  it("decodes raw hex, 0x-hex, and base64 while rejecting malformed inputs", () => {
    expect(parseRelayIxData("0102ff")).toEqual(new Uint8Array([1, 2, 255]));
    expect(parseRelayIxData("0x0102ff")).toEqual(new Uint8Array([1, 2, 255]));
    expect(parseRelayIxData(Buffer.from([9, 10, 11, 12]).toString("base64"))).toEqual(
      new Uint8Array([9, 10, 11, 12]),
    );
    expect(parseRelayIxData("")).toBeNull();
    expect(parseRelayIxData("0xabc")).toBeNull();
    expect(parseRelayIxData("not!valid!data")).toBeNull();
  });
});

describe("createRelayProvider", () => {
  it("quotes keyless with indicative user and builds from raw instructions + ALTs", async () => {
    const acc = await takerAccounts(TAKER, SOL, USDC);
    if (acc === null) throw new Error("reviewed mints");
    const swapIx = await makeJupiterIx(57_520_870n);
    const ataIx: Ix = {
      programAddress: ATA_PROGRAM,
      accounts: [
        { address: acc.taker, role: "ws" },
        { address: acc.destination, role: "w" },
        { address: acc.taker, role: "r" },
        { address: address(USDC), role: "r" },
      ],
      data: new Uint8Array([1]),
    };
    const syncNativeIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [{ address: acc.source, role: "w" }],
      data: new Uint8Array([17]),
    };
    const closeWsolIx: Ix = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: acc.source, role: "w" },
        { address: acc.taker, role: "w" },
        { address: acc.taker, role: "ws" },
      ],
      data: new Uint8Array([9]),
    };
    const ixs = [
      toRelayIx(setComputeUnitLimit(200_000), "hex"),
      toRelayIx(ataIx, "0xhex"),
      toRelayIx(syncNativeIx, "hex"),
      toRelayIx(swapIx, "base64"),
      toRelayIx(closeWsolIx, "hex"),
    ];

    const { provider, ctx, calls, clock } = setup({
      [QUOTE_URL]: () => ({ json: relayResponse({ instructions: ixs, alts: [ALT_ADDR] }) }),
    });

    expect(provider.id).toBe("relay");
    expect(provider.kind).toBe("intent");
    expect(provider.needsKey).toBe(false);
    expect(provider.needsWallet).toBe(false);

    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    expect(quoted.quote).toMatchObject({
      provider: "relay",
      out: 57_520_870n,
      providerMin: 57_233_266n,
      route: [{ venue: "Relay", inMint: SOL, outMint: USDC, shareBps: 10_000 }],
      fees: [],
    });
    const sentQuoteBody = (await calls[0]?.request.clone().json()) as Record<string, unknown>;
    expect(sentQuoteBody).toMatchObject({
      user: RELAY_INDICATIVE_USER,
      originChainId: RELAY_SOLANA_CHAIN_ID,
      destinationChainId: RELAY_SOLANA_CHAIN_ID,
      originCurrency: RELAY_NATIVE_SOL,
      destinationCurrency: USDC,
      amount: "1000000000",
      tradeType: "EXACT_INPUT",
      slippageTolerance: "50",
    });
    expect(calls[0]?.request.headers.get("x-api-key")).toBeNull();

    clock.advance(RELAY_KEYLESS_PACE.intervalMs);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    const sentBuildBody = (await calls[1]?.request.clone().json()) as Record<string, unknown>;
    expect(sentBuildBody["user"]).toBe(TAKER);
    expect(built.parts).toMatchObject({
      quotedOut: 57_520_870n,
      providerMin: 57_233_266n,
      lookupTables: [ALT_ADDR],
      sourceAccount: acc.source,
      destinationAccount: acc.destination,
    });
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
    expect(built.parts.swap.data).toEqual(swapIx.data);
  });

  it("sends optional x-api-key header when configured", async () => {
    const { provider, ctx, calls } = setup(
      { [QUOTE_URL]: () => ({ json: relayResponse() }) },
      { withKey: true },
    );
    const quoted = await provider.quote(REQUEST, ctx);
    expect(quoted.ok).toBe(true);
    expect(calls[0]?.request.headers.get("x-api-key")).toBe("relay-secret-key");
  });

  it("supports base64 compiled v0 transaction fallback in build()", async () => {
    const swapIx = await makeJupiterIx(57_520_870n);
    const compiled = compileV0({
      payer: address(TAKER),
      instructions: [setComputeUnitLimit(200_000), swapIx],
      blockhash: BLOCKHASH,
      tables: [],
      keepStatic: [],
    });
    const txBase64 = Buffer.from(unsignedTransaction(compiled.message)).toString("base64");
    const { provider, ctx, clock } = setup({
      [QUOTE_URL]: () => ({ json: relayResponse({ transaction: txBase64 }) }),
    });
    const quoted = await provider.quote(REQUEST, ctx);
    if (!quoted.ok) throw new Error(quoted.status);
    clock.advance(RELAY_KEYLESS_PACE.intervalMs);
    const built = await provider.build(quoted.quote, TAKER, ctx);
    if (!built.ok) throw new Error(built.status);
    expect(built.parts.swap.programAddress).toBe(JUPITER_PROGRAM);
  });

  it("maps HTTP 400 to no_route and backs off on HTTP 429", async () => {
    const noRoute = setup({ [QUOTE_URL]: { status: 400, json: { message: "No route found" } } });
    expect(await noRoute.provider.quote(REQUEST, noRoute.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    const limited = setup({ [QUOTE_URL]: { status: 429, headers: { "retry-after": "5" } } });
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(await limited.provider.quote(REQUEST, limited.ctx)).toEqual({
      ok: false,
      status: "rate_limited",
    });
    expect(limited.calls).toHaveLength(1);
  });

  it("refuses worse_than_shown, foreign signers, unknown programs, and app fees", async () => {
    const swapIx = await makeJupiterIx(57_520_870n);

    // 1. worse_than_shown
    let step = 0;
    const worse = setup({
      [QUOTE_URL]: () => ({
        json: relayResponse({
          out: step++ === 0 ? "57520870" : "56000000",
          minOut: step === 1 ? "57233266" : "55720000",
          instructions: [toRelayIx(swapIx)],
        }),
      }),
    });
    const qWorse = await worse.provider.quote(REQUEST, worse.ctx);
    if (!qWorse.ok) throw new Error(qWorse.status);
    worse.clock.advance(RELAY_KEYLESS_PACE.intervalMs);
    expect(await worse.provider.build(qWorse.quote, TAKER, worse.ctx)).toEqual({
      ok: false,
      status: "no_route",
    });

    // 2. foreign signer on swap instruction
    const foreignSwap = await makeJupiterIx(57_520_870n, FOREIGN);
    const foreign = setup({
      [QUOTE_URL]: () => ({ json: relayResponse({ instructions: [toRelayIx(foreignSwap)] }) }),
    });
    const qForeign = await foreign.provider.quote(REQUEST, foreign.ctx);
    if (!qForeign.ok) throw new Error(qForeign.status);
    foreign.clock.advance(RELAY_KEYLESS_PACE.intervalMs);
    expect(await foreign.provider.build(qForeign.quote, TAKER, foreign.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });

    // 3. unknown program / foreign system transfer
    const unknownIx: Ix = {
      programAddress: UNKNOWN_PROGRAM,
      accounts: [],
      data: new Uint8Array([1, 2, 3]),
    };
    const foreignTransfer: Ix = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: address(TAKER), role: "ws" },
        { address: FOREIGN, role: "w" },
      ],
      data: new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]),
    };
    for (const badIx of [unknownIx, foreignTransfer]) {
      const s = setup({
        [QUOTE_URL]: () => ({
          json: relayResponse({ instructions: [toRelayIx(badIx), toRelayIx(swapIx)] }),
        }),
      });
      const q = await s.provider.quote(REQUEST, s.ctx);
      if (!q.ok) throw new Error(q.status);
      s.clock.advance(RELAY_KEYLESS_PACE.intervalMs);
      expect(await s.provider.build(q.quote, TAKER, s.ctx)).toEqual({
        ok: false,
        status: "invalid_response",
      });
    }

    // 4. non-zero app fee refused at quote parse time
    const fee = setup({ [QUOTE_URL]: () => ({ json: relayResponse({ appFee: "50000" }) }) });
    expect(await fee.provider.quote(REQUEST, fee.ctx)).toEqual({
      ok: false,
      status: "invalid_response",
    });
  });

  it("exports RELAY_ENTRY with key: optional supporting keyless and keyed creation", () => {
    const clock = fixedClock();
    const deps = {
      clock,
      timers: fakeTimers(clock),
      rpc: { getMultipleAccounts: async () => [] } as unknown as Rpc,
    };
    expect(RELAY_ENTRY.id).toBe("relay");
    expect(RELAY_ENTRY.key).toBe("optional");
    expect(RELAY_ENTRY.create(null, deps).id).toBe("relay");
    expect(
      RELAY_ENTRY.create(
        {
          key: { reveal: () => "k", toString: () => "***", toJSON: () => "***" },
          secret: null,
          passphrase: null,
          project: null,
        },
        deps,
      ).id,
    ).toBe("relay");
    expect(COMPUTE_BUDGET_PROGRAM).toBeDefined();
  });
});
