import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM } from "@upb/solana/constants";
import type { Ix } from "@upb/solana/types";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseBinanceQuote, parseBinanceSwapInstruction } from "./parse";
import {
  BINANCE_INNER_PROGRAMS,
  BINANCE_ROUTER_PROGRAM,
  BINANCE_SWAP_ACCOUNTS,
  BINANCE_SWAP_DATA,
} from "./program";
import {
  checkBinanceBuildPinning,
  checkBinanceRouteGraph,
  checkBinanceSwapInstruction,
} from "./route";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER_ADDR = address("4sKLJ1Qoudh8PJyqBeuKocYdsZvxTcRShUt9aKqwhgvC");

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

const hop = (inMint: typeof WSOL, outMint: typeof USDC, venue = "Whirlpool"): RouteHop => ({
  venue,
  inMint,
  outMint,
  shareBps: 10_000,
});

function clone<T>(value: T): T {
  return structuredClone(value);
}

describe("Binance route graph checks", () => {
  it("accepts direct, multi-hop, and split DAG routes from sell to buy", () => {
    expect(checkBinanceRouteGraph([hop(WSOL, USDC)], WSOL, USDC)).toBeNull();
    expect(checkBinanceRouteGraph([hop(WSOL, USDT), hop(USDT, USDC)], WSOL, USDC)).toBeNull();
    expect(
      checkBinanceRouteGraph(
        [hop(WSOL, USDC, "Whirlpool"), hop(WSOL, USDT, "Raydium"), hop(USDT, USDC, "Meteora")],
        WSOL,
        USDC,
      ),
    ).toBeNull();
  });

  it("refuses empty, overlong, self-looping, cyclic, disconnected, and dead-end routes", () => {
    expect(checkBinanceRouteGraph([], WSOL, USDC)).toBe("route_empty");
    expect(checkBinanceRouteGraph(Array(9).fill(hop(WSOL, USDC)), WSOL, USDC)).toBe(
      "route_too_long",
    );
    expect(checkBinanceRouteGraph([hop(WSOL, WSOL)], WSOL, USDC)).toBe("route_self_loop");
    expect(checkBinanceRouteGraph([hop(WSOL, USDT), hop(USDT, WSOL)], WSOL, USDC)).toBe(
      "route_loops_to_sell",
    );
    expect(checkBinanceRouteGraph([hop(WSOL, USDC), hop(USDC, USDT)], WSOL, USDC)).toBe(
      "route_leaves_buy",
    );
    expect(checkBinanceRouteGraph([hop(USDT, USDC)], WSOL, USDC)).toBe("route_missing_start");
    expect(checkBinanceRouteGraph([hop(WSOL, USDT)], WSOL, USDC)).toBe("route_missing_end");
    expect(checkBinanceRouteGraph([hop(WSOL, USDC), hop(JUP, USDC)], WSOL, USDC)).toBe(
      "route_disconnected",
    );
    expect(checkBinanceRouteGraph([hop(WSOL, USDC), hop(WSOL, JUP)], WSOL, USDC)).toBe(
      "route_dead_end",
    );
    expect(
      checkBinanceRouteGraph(
        [hop(WSOL, USDT), hop(USDT, JUP), hop(JUP, USDT), hop(USDT, USDC)],
        WSOL,
        USDC,
      ),
    ).toBe("route_cycle");
  });

  it("refuses a disconnected dexRouterList inside /quote", () => {
    const base = loadFixture(FIXTURES, "quote-sol-usdc.constructed.json") as {
      data: Record<string, unknown>[];
    };
    const mutated = clone(base);
    // Keep only Jupiter SWAP entry and point its hop at USDT instead of USDC.
    const jup = mutated.data[2];
    if (jup) {
      const list = jup["dexRouterList"] as { toToken: { tokenContractAddress: string } }[];
      if (list[0]) list[0].toToken.tokenContractAddress = USDT;
      mutated.data = [jup];
    }
    expect(parseBinanceQuote(mutated, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "route_missing_end",
    });
  });
});

describe("Binance amount, slippage, and minimum checks", () => {
  it("refuses mint, amount, slippage, and minimum mismatches in /swap-instruction", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const base = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json") as {
      data: {
        routerResult: Record<string, unknown>;
        tx: Record<string, unknown>;
      };
    };

    // Wrong buy mint.
    const wrongMint = clone(base);
    (wrongMint.data.routerResult["toToken"] as Record<string, unknown>)["tokenContractAddress"] =
      USDT;
    expect(parseBinanceSwapInstruction(wrongMint, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });

    // Wrong input amount.
    const wrongAmount = clone(base);
    wrongAmount.data.routerResult["fromTokenAmount"] = "99999999";
    expect(parseBinanceSwapInstruction(wrongAmount, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    // Zero output → no_route.
    const zeroOut = clone(base);
    zeroOut.data.routerResult["toTokenAmount"] = "0";
    zeroOut.data.tx["minReceiveAmount"] = "0";
    expect(parseBinanceSwapInstruction(zeroOut, REQ, accounts)).toEqual({
      ok: false,
      status: "no_route",
      reason: "zero_out",
    });

    // Provider minimum looser than our 50 bps floor (15_158_394).
    const looseMin = clone(base);
    looseMin.data.tx["minReceiveAmount"] = "15158393";
    expect(parseBinanceSwapInstruction(looseMin, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });

    // Provider minimum above quoted output.
    const minAboveOut = clone(base);
    minAboveOut.data.tx["minReceiveAmount"] = "15234568";
    expect(parseBinanceSwapInstruction(minAboveOut, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_above_out",
    });

    // Slippage mismatch.
    const wrongSlippage = clone(base);
    wrongSlippage.data.tx["slippagePercent"] = "1";
    expect(parseBinanceSwapInstruction(wrongSlippage, REQ, accounts)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "slippage_mismatch",
    });
  });
});

describe("Binance SwapWithPositiveSlippageV4 instruction and pinning checks", () => {
  async function parsedFixtureSwap(): Promise<{ swap: Ix; out: ReturnType<typeof raw> }> {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const json = loadFixture(FIXTURES, "swap-instruction-sol-usdc.constructed.json");
    const res = parseBinanceSwapInstruction(json, REQ, accounts);
    if (!res.ok) throw new Error(`unexpected parse failure: ${res.reason}`);
    return { swap: res.build.swap, out: res.build.out };
  }

  it("refuses any mismatch in swap accounts or encoded amounts/CPI length", async () => {
    const accounts = await takerAccounts(TAKER, WSOL, USDC);
    if (accounts === null) throw new Error("accounts");
    const { swap, out } = await parsedFixtureSwap();
    expect(checkBinanceSwapInstruction(swap, REQ, accounts, out, "Jupiter")).toBeNull();

    const mutateAcct = (idx: number, patch: Partial<Ix["accounts"][number]>): Ix => ({
      ...swap,
      accounts: swap.accounts.map((a, i) => (i === idx ? { ...a, ...patch } : a)),
    });

    // Allowlisted LiquidMesh and DFlow inner programs pass when bound to matching vendorName.
    for (const vendor of ["LiquidMesh", "DFlow"] as const) {
      const innerProgram = BINANCE_INNER_PROGRAMS[vendor];
      if (!innerProgram) throw new Error(`missing ${vendor}`);
      expect(
        checkBinanceSwapInstruction(
          mutateAcct(BINANCE_SWAP_ACCOUNTS.innerProgram, { address: innerProgram }),
          REQ,
          accounts,
          out,
          vendor,
        ),
      ).toBeNull();
    }

    // Inner program allowlist refuses System, re-entrant router, arbitrary programs, writable
    // inner programs, unknown vendors, and vendorName/program mismatches.
    for (const badInner of [
      SYSTEM_PROGRAM,
      BINANCE_ROUTER_PROGRAM,
      OTHER_ADDR,
      BINANCE_INNER_PROGRAMS["LiquidMesh"] as typeof OTHER_ADDR,
    ]) {
      expect(
        checkBinanceSwapInstruction(
          mutateAcct(BINANCE_SWAP_ACCOUNTS.innerProgram, { address: badInner }),
          REQ,
          accounts,
          out,
          "Jupiter",
        ),
      ).toBe("swap_inner_program");
    }
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.innerProgram, { role: "w" }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_inner_program");
    expect(checkBinanceSwapInstruction(swap, REQ, accounts, out, "UnreviewedDex")).toBe(
      "swap_inner_program",
    );

    // Source ATA mismatch (e.g. createAccountWithSeed temp account instead of taker ATA).
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.sourceTokenAccount, { address: OTHER_ADDR }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_source");

    // Destination ATA mismatch or read-only.
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.destinationTokenAccount, { address: OTHER_ADDR }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_destination");
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.destinationTokenAccount, { role: "r" }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_destination");

    // Mint or token program mismatch.
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.destinationMint, { address: OTHER_ADDR }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_mints");
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.destinationTokenProgram, { address: TOKEN_2022_PROGRAM }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_token_programs");

    // Mismatched collection accounts[8] vs accounts[9] (e.g. separate hidden fee recipient).
    expect(
      checkBinanceSwapInstruction(
        mutateAcct(BINANCE_SWAP_ACCOUNTS.collectionAccountB, { address: OTHER_ADDR }),
        REQ,
        accounts,
        out,
        "Jupiter",
      ),
    ).toBe("swap_collection_accounts");

    // Encoded inAmount mismatch at offset 9.
    const badIn = new Uint8Array(swap.data);
    new DataView(badIn.buffer).setBigUint64(BINANCE_SWAP_DATA.inAmount, 99_999_999n, true);
    expect(
      checkBinanceSwapInstruction({ ...swap, data: badIn }, REQ, accounts, out, "Jupiter"),
    ).toBe("swap_amount");

    // Non-zero fee/commission bytes at offsets 17..20 or 29..30 must fail closed.
    const nonZeroFeeA = new Uint8Array(swap.data);
    new DataView(nonZeroFeeA.buffer).setUint32(BINANCE_SWAP_DATA.feeFieldA, 30, true);
    expect(
      checkBinanceSwapInstruction({ ...swap, data: nonZeroFeeA }, REQ, accounts, out, "Jupiter"),
    ).toBe("swap_fee");
    const nonZeroFeeB = new Uint8Array(swap.data);
    new DataView(nonZeroFeeB.buffer).setUint16(BINANCE_SWAP_DATA.feeFieldB, 1, true);
    expect(
      checkBinanceSwapInstruction({ ...swap, data: nonZeroFeeB }, REQ, accounts, out, "Jupiter"),
    ).toBe("swap_fee");

    // Encoded expectOut below quoted output at offset 21 (would skim quoted output).
    const lowOut = new Uint8Array(swap.data);
    new DataView(lowOut.buffer).setBigUint64(BINANCE_SWAP_DATA.expectOut, out - 1n, true);
    expect(
      checkBinanceSwapInstruction({ ...swap, data: lowOut }, REQ, accounts, out, "Jupiter"),
    ).toBe("swap_expect_out");

    // Embedded CPI data length mismatch at offset 31.
    const badLen = new Uint8Array(swap.data);
    new DataView(badLen.buffer).setUint32(BINANCE_SWAP_DATA.cpiDataLen, 99, true);
    expect(
      checkBinanceSwapInstruction({ ...swap, data: badLen }, REQ, accounts, out, "Jupiter"),
    ).toBe("swap_cpi_length");
  });

  it("refuses vendor switch or output downgrade between fresh quote and swap-instruction", () => {
    const quoted = { vendorName: "Jupiter", out: raw(15_234_567n) };
    expect(
      checkBinanceBuildPinning(quoted, { vendorName: "Jupiter", out: raw(15_234_567n) }),
    ).toBeNull();
    expect(
      checkBinanceBuildPinning(quoted, { vendorName: "Jupiter", out: raw(15_234_568n) }),
    ).toBeNull();
    expect(
      checkBinanceBuildPinning(quoted, { vendorName: "LiquidMesh", out: raw(15_234_567n) }),
    ).toBe("vendor_changed");
    expect(checkBinanceBuildPinning(quoted, { vendorName: "Jupiter", out: raw(15_234_566n) })).toBe(
      "out_downgraded",
    );
  });
});
