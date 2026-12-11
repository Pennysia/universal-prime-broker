import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "@upb/solana/constants";
import type { Rpc } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { decomposeLiquidMeshSwap, parseLiquidMeshQuote } from "./parse";
import { LIQUIDMESH_ROUTER_PROGRAM, LIQUIDMESH_SWAP_DISCRIMINATOR } from "./program";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const AUTH = address("6TYDxGmVxkBPBmEfnmLXx6jVff9LknsjRHqdTjVyZmG8");
const EVENT_AUTH = address("275r6rNn5nRKn3ZWPC5fxdi6e42nHEaYTkmUCDxF1uxj");
const POOL_A = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";
const POOL_B = "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2";
const BLOCKHASH = blockhash("11111111111111111111111111111111");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const noRpc: Pick<Rpc, "getMultipleAccounts"> = {
  async getMultipleAccounts() {
    throw new Error("unexpected RPC call");
  },
};

function quoteFixture() {
  return structuredClone(loadFixture(FIXTURES, "quote-wsol-usdc.constructed.json")) as {
    code: number;
    msg: string;
    data: Record<string, unknown>;
  };
}

async function swapJsonWith(params: {
  inMint?: Address;
  outMint?: Address;
  amountIn?: bigint;
  expectOut?: bigint;
  minReturn?: bigint;
}) {
  const accounts = await takerAccounts(TAKER, WSOL, USDC);
  if (accounts === null) throw new Error("accounts");
  const data = new Uint8Array(40);
  data.set(LIQUIDMESH_SWAP_DISCRIMINATOR, 0);
  const dv = new DataView(data.buffer);
  dv.setBigUint64(8, params.amountIn ?? 100_000_000n, true);
  dv.setBigUint64(16, params.expectOut ?? 14_820_000n, true);
  dv.setBigUint64(24, params.minReturn ?? 14_745_900n, true);
  const ix = {
    programAddress: LIQUIDMESH_ROUTER_PROGRAM,
    accounts: [
      { address: accounts.taker, role: AccountRole.WRITABLE_SIGNER },
      { address: params.inMint ?? address(WSOL), role: AccountRole.READONLY },
      { address: params.outMint ?? address(USDC), role: AccountRole.READONLY },
      { address: AUTH, role: AccountRole.WRITABLE },
      { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
      { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      { address: ATA_PROGRAM, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: EVENT_AUTH, role: AccountRole.READONLY },
      { address: LIQUIDMESH_ROUTER_PROGRAM, role: AccountRole.READONLY },
      { address: accounts.source, role: AccountRole.WRITABLE },
      { address: accounts.destination, role: AccountRole.WRITABLE },
      { address: address(POOL_A), role: AccountRole.WRITABLE },
    ],
    data,
  };
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(accounts.taker, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: BLOCKHASH, lastValidBlockHeight: 100n },
        m,
      ),
    (m) => appendTransactionMessageInstruction(ix, m),
  );
  const wire = new Uint8Array(getTransactionEncoder().encode(compileTransaction(msg)));
  return {
    accounts,
    json: {
      code: 0,
      msg: "success",
      data: { swapTransaction: Buffer.from(wire).toString("base64") },
    },
  };
}

describe("LiquidMesh quote route and echo checks", () => {
  it("accepts connected multi-hop and split routes whose plan amounts sum to our exact input", () => {
    const f = quoteFixture();
    f.data["routePlans"] = [
      {
        amount: "60000000",
        router: `${WSOL} - ${USDC}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: JUP,
            dexes: [{ dex: "MeteoraDlmm", poolAddress: POOL_A, weight: 100 }],
          },
          {
            fromToken: JUP,
            toToken: USDC,
            dexes: [
              { dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 70 },
              { dex: "WhirlpoolV2", poolAddress: POOL_B, weight: 30 },
            ],
          },
        ],
      },
      {
        amount: "40000000",
        router: `${WSOL} - ${USDC}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: USDC,
            dexes: [{ dex: "RaydiumCpmm", poolAddress: POOL_B, weight: 100 }],
          },
        ],
      },
    ];
    const parsed = parseLiquidMeshQuote(f, REQ);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.quote.route).toHaveLength(4);
    expect(parsed.quote.route.map((h) => h.shareBps)).toEqual([6000, 4200, 1800, 4000]);
  });

  it("refuses top-level input/output mint mismatch and input amount mismatch", () => {
    const wrongSell = quoteFixture();
    wrongSell.data["inputToken"] = JUP;
    expect(parseLiquidMeshQuote(wrongSell, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    const wrongBuy = quoteFixture();
    wrongBuy.data["outputToken"] = JUP;
    expect(parseLiquidMeshQuote(wrongBuy, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    const wrongAmount = quoteFixture();
    wrongAmount.data["inputAmount"] = "99999999";
    expect(parseLiquidMeshQuote(wrongAmount, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });
  });

  it("refuses zero output and zero post-slippage floor as no_route even with empty routePlans", () => {
    const zeroOut = quoteFixture();
    zeroOut.data["outputAmount"] = "0";
    zeroOut.data["routePlans"] = [];
    expect(parseLiquidMeshQuote(zeroOut, REQ)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });

    const dustOut = quoteFixture();
    dustOut.data["outputAmount"] = "1";
    dustOut.data["routePlans"] = [];
    expect(parseLiquidMeshQuote(dustOut, REQ)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_floor",
    });
  });

  it("fails closed without dividing by zero when request.amount is 0n", () => {
    const zeroReq: QuoteRequest = { ...REQ, amount: raw(0n) };
    expect(parseLiquidMeshQuote(quoteFixture(), zeroReq)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    const echoedZero = quoteFixture();
    echoedZero.data["inputAmount"] = "0";
    expect(parseLiquidMeshQuote(echoedZero, zeroReq)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });
  });

  it("refuses disconnected routes (wrong start, broken chain, wrong end)", () => {
    const wrongStart = quoteFixture();
    wrongStart.data["routePlans"] = [
      {
        amount: "100000000",
        router: `${JUP} - ${USDC}`,
        subRouters: [
          {
            fromToken: JUP,
            toToken: USDC,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 100 }],
          },
        ],
      },
    ];
    expect(parseLiquidMeshQuote(wrongStart, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "disconnected_route",
    });

    const brokenChain = quoteFixture();
    brokenChain.data["routePlans"] = [
      {
        amount: "100000000",
        router: `${WSOL} - ${USDC}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: JUP,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 100 }],
          },
          {
            fromToken: BONK,
            toToken: USDC,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_B, weight: 100 }],
          },
        ],
      },
    ];
    expect(parseLiquidMeshQuote(brokenChain, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "disconnected_route",
    });

    const wrongEnd = quoteFixture();
    wrongEnd.data["routePlans"] = [
      {
        amount: "100000000",
        router: `${WSOL} - ${JUP}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: JUP,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 100 }],
          },
        ],
      },
    ];
    expect(parseLiquidMeshQuote(wrongEnd, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_end_mismatch",
    });

    const selfLoop = quoteFixture();
    selfLoop.data["routePlans"] = [
      {
        amount: "100000000",
        router: `${WSOL} - ${USDC}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: WSOL,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 100 }],
          },
          {
            fromToken: WSOL,
            toToken: USDC,
            dexes: [{ dex: "RaydiumClmmV2", poolAddress: POOL_B, weight: 100 }],
          },
        ],
      },
    ];
    expect(parseLiquidMeshQuote(selfLoop, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "self_loop_hop",
    });
  });

  it("refuses route plan amounts under/over input and hop weights not summing to 100", () => {
    const under = quoteFixture();
    const underPlan = (under.data["routePlans"] as Record<string, unknown>[])[0];
    if (underPlan) underPlan["amount"] = "99999999";
    expect(parseLiquidMeshQuote(under, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "plan_amount_mismatch",
    });

    const over = quoteFixture();
    const overPlan = (over.data["routePlans"] as Record<string, unknown>[])[0];
    if (overPlan) overPlan["amount"] = "100000001";
    expect(parseLiquidMeshQuote(over, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "plan_amount_overflow",
    });

    const badWeights = quoteFixture();
    badWeights.data["routePlans"] = [
      {
        amount: "100000000",
        router: `${WSOL} - ${USDC}`,
        subRouters: [
          {
            fromToken: WSOL,
            toToken: USDC,
            dexes: [
              { dex: "RaydiumClmmV2", poolAddress: POOL_A, weight: 60 },
              { dex: "WhirlpoolV2", poolAddress: POOL_B, weight: 30 },
            ],
          },
        ],
      },
    ];
    expect(parseLiquidMeshQuote(badWeights, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "hop_weight_sum",
    });
  });
});

describe("LiquidMesh swap instruction amount, mint, and minimum checks", () => {
  it("refuses mismatched input/output mints in the swap instruction", async () => {
    const wrongIn = await swapJsonWith({ inMint: address(JUP) });
    expect(
      await decomposeLiquidMeshSwap(wrongIn.json, REQ, wrongIn.accounts, raw(14_820_000n), noRpc),
    ).toEqual({ ok: false, status: "invalid_response", reason: "swap_mints" });

    const wrongOut = await swapJsonWith({ outMint: address(JUP) });
    expect(
      await decomposeLiquidMeshSwap(wrongOut.json, REQ, wrongOut.accounts, raw(14_820_000n), noRpc),
    ).toEqual({ ok: false, status: "invalid_response", reason: "swap_mints" });
  });

  it("refuses mismatched amountIn or expectAmountOut in swap instruction data", async () => {
    const wrongIn = await swapJsonWith({ amountIn: 100_000_001n });
    expect(
      await decomposeLiquidMeshSwap(wrongIn.json, REQ, wrongIn.accounts, raw(14_820_000n), noRpc),
    ).toEqual({ ok: false, status: "invalid_response", reason: "swap_amount" });

    const wrongQuoted = await swapJsonWith({ expectOut: 14_819_999n });
    expect(
      await decomposeLiquidMeshSwap(
        wrongQuoted.json,
        REQ,
        wrongQuoted.accounts,
        raw(14_820_000n),
        noRpc,
      ),
    ).toEqual({ ok: false, status: "invalid_response", reason: "swap_quoted_out" });
  });

  it("refuses a provider minimum looser than our slippage or above quotedOut", async () => {
    // floorAfterSlippage(14_820_000n, 50) === 14_745_900n; 14_745_899n is 1 unit too loose.
    const looser = await swapJsonWith({ minReturn: 14_745_899n });
    expect(
      await decomposeLiquidMeshSwap(looser.json, REQ, looser.accounts, raw(14_820_000n), noRpc),
    ).toEqual({ ok: false, status: "invalid_response", reason: "min_below_floor" });

    // Tighter minimum (>= floor, <= quotedOut) is accepted.
    const tighter = await swapJsonWith({ minReturn: 14_750_000n });
    const ok = await decomposeLiquidMeshSwap(
      tighter.json,
      REQ,
      tighter.accounts,
      raw(14_820_000n),
      noRpc,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.parts.providerMin).toBe(14_750_000n);

    // Minimum above quotedOut is impossible and refused.
    const above = await swapJsonWith({ minReturn: 14_820_001n });
    expect(
      await decomposeLiquidMeshSwap(above.json, REQ, above.accounts, raw(14_820_000n), noRpc),
    ).toEqual({ ok: false, status: "invalid_response", reason: "min_above_out" });
  });
});
