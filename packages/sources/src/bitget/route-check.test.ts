import { mint, raw, wallet } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import { TOKEN_2022_PROGRAM } from "@upb/solana/constants";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { parseBitgetQuote, parseBitgetSwap } from "./parse";
import { checkBitgetRoutePath } from "./route-check";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const WSOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = mint("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const JUP = mint("JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN");
const TAKER = wallet("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");
const OTHER_ACCT = "5qvgoghnGteY5GbA124TFD1numU7Vdf6ejKg8PhNN3XL";

const REQ: QuoteRequest = {
  sell: WSOL,
  buy: USDC,
  amount: raw(100_000_000n),
  slippageBps: 50,
  taker: TAKER,
};

interface SwapFixture {
  data: {
    toAmount: string;
    minToAmount: string;
    fromContract?: string;
    toContract?: string;
    fromAmount?: string;
    routePath?: unknown;
    instructionLists: Array<{
      programId: string;
      accounts: Array<{ pubkey: string; isSigner: boolean; isWritable: boolean }>;
      data: string;
    }>;
  };
}

function loadBgw(): SwapFixture {
  return structuredClone(
    loadFixture(FIXTURES, "swap-bgw-sol-usdc.constructed.json"),
  ) as SwapFixture;
}

function loadBgwV4(): SwapFixture {
  return structuredClone(
    loadFixture(FIXTURES, "swap-bgw-v4-sol-usdc.constructed.json"),
  ) as SwapFixture;
}

function loadJup(): SwapFixture {
  return structuredClone(
    loadFixture(FIXTURES, "swap-jup-sol-usdc.constructed.json"),
  ) as SwapFixture;
}

async function accs() {
  const a = await takerAccounts(TAKER, WSOL, USDC);
  if (a === null) throw new Error("accounts");
  return a;
}

describe("bitget route and amount checks", () => {
  it("refuses a provider minimum looser than our slippage floor by even 1 raw unit", async () => {
    const a = await accs();
    const json = loadBgw();
    // Floor for 18_450_000 at 50 bps is 18_357_750; 18_357_749 is 1 unit too loose.
    json.data.minToAmount = "18357749";
    const ix = json.data.instructionLists[3];
    if (!ix) throw new Error("swap ix");
    const buf = Buffer.from(ix.data, "base64");
    buf.writeBigUInt64LE(18_357_749n, 25);
    ix.data = buf.toString("base64");

    expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_below_floor",
    });
  });

  it("refuses a provider minimum above quoted output", async () => {
    const a = await accs();
    const json = loadBgw();
    json.data.minToAmount = "18450001";
    expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "min_above_out",
    });
  });

  it("refuses mismatched input amount in swap instruction bytes", async () => {
    const a = await accs();
    const json = loadBgw();
    const ix = json.data.instructionLists[3];
    if (!ix) throw new Error("swap ix");
    const buf = Buffer.from(ix.data, "base64");
    buf.writeBigUInt64LE(100_000_001n, 9);
    ix.data = buf.toString("base64");

    expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });
  });

  it("refuses mismatched quoted output or min-out inside bgw swap instruction bytes", async () => {
    const a = await accs();
    const badOut = loadBgw();
    const ix1 = badOut.data.instructionLists[3];
    if (!ix1) throw new Error("swap ix");
    const buf1 = Buffer.from(ix1.data, "base64");
    buf1.writeBigUInt64LE(18_450_001n, 17);
    ix1.data = buf1.toString("base64");
    expect(parseBitgetSwap(badOut, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_out",
    });

    const badMin = loadBgw();
    const ix2 = badMin.data.instructionLists[3];
    if (!ix2) throw new Error("swap ix");
    const buf2 = Buffer.from(ix2.data, "base64");
    buf2.writeBigUInt64LE(18_357_751n, 25);
    ix2.data = buf2.toString("base64");
    expect(parseBitgetSwap(badMin, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_min_out",
    });
  });

  it("refuses mismatched slippage in jupiter-router swap instruction bytes", async () => {
    const a = await accs();
    const json = loadJup();
    const ix = json.data.instructionLists[1];
    if (!ix) throw new Error("swap ix");
    const buf = Buffer.from(ix.data, "base64");
    buf.writeUInt16LE(100, 25); // asked 50 bps, router encoded 100 bps
    ix.data = buf.toString("base64");
    expect(parseBitgetSwap(json, REQ, a, "jupiter")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_slippage",
    });
  });

  it("refuses wrong source or destination mint in swap accounts", async () => {
    const a = await accs();
    for (const idx of [5, 6]) {
      const json = loadBgw();
      const acct = json.data.instructionLists[3]?.accounts[idx];
      if (!acct) throw new Error("acct");
      acct.pubkey = USDT;
      expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "mint_mismatch",
      });
    }
  });

  it("refuses wrong source or destination token program in swap accounts", async () => {
    const a = await accs();
    const json = loadBgw();
    const acct = json.data.instructionLists[3]?.accounts[7];
    if (!acct) throw new Error("acct");
    acct.pubkey = TOKEN_2022_PROGRAM;
    expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_token_program",
    });
  });

  it("refuses non-ATA or read-only source/destination token accounts", async () => {
    const a = await accs();
    const badSrc = loadBgw();
    const srcAcct = badSrc.data.instructionLists[3]?.accounts[9];
    if (!srcAcct) throw new Error("src");
    srcAcct.pubkey = OTHER_ACCT;
    expect(parseBitgetSwap(badSrc, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_source",
    });

    const badDest = loadBgw();
    const dstAcct = badDest.data.instructionLists[3]?.accounts[10];
    if (!dstAcct) throw new Error("dst");
    dstAcct.pubkey = OTHER_ACCT;
    expect(parseBitgetSwap(badDest, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_destination",
    });

    const roDest = loadJup();
    const roAcct = roDest.data.instructionLists[1]?.accounts[5];
    if (!roAcct) throw new Error("ro");
    roAcct.isWritable = false;
    expect(parseBitgetSwap(roDest, REQ, a, "jupiter")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_destination",
    });
  });

  it("enforces shifted mint, token-program, ATA and min-out indices on swap_spl_white_v4", async () => {
    const a = await accs();
    expect(parseBitgetSwap(loadBgwV4(), REQ, a, "bgwaggregator").ok).toBe(true);

    // Mints sit at [6] and [7] on bgw_white_v4 (shifted by optional account [4])
    for (const idx of [6, 7]) {
      const json = loadBgwV4();
      const acct = json.data.instructionLists[1]?.accounts[idx];
      if (!acct) throw new Error("acct");
      acct.pubkey = USDT;
      expect(parseBitgetSwap(json, REQ, a, "bgwaggregator")).toEqual({
        ok: false,
        status: "invalid_response",
        reason: "mint_mismatch",
      });
    }

    // Token programs sit at [8] and [9]
    const badProg = loadBgwV4();
    const progAcct = badProg.data.instructionLists[1]?.accounts[8];
    if (!progAcct) throw new Error("prog");
    progAcct.pubkey = TOKEN_2022_PROGRAM;
    expect(parseBitgetSwap(badProg, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_token_program",
    });

    // Source and destination ATAs sit at [10] and [11]
    const badSrc = loadBgwV4();
    const src = badSrc.data.instructionLists[1]?.accounts[10];
    if (!src) throw new Error("src");
    src.pubkey = OTHER_ACCT;
    expect(parseBitgetSwap(badSrc, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_source",
    });

    const badDst = loadBgwV4();
    const dst = badDst.data.instructionLists[1]?.accounts[11];
    if (!dst) throw new Error("dst");
    dst.pubkey = OTHER_ACCT;
    expect(parseBitgetSwap(badDst, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_destination",
    });

    // min_out mismatch at offset 25
    const badMin = loadBgwV4();
    const ix = badMin.data.instructionLists[1];
    if (!ix) throw new Error("ix");
    const buf = Buffer.from(ix.data, "base64");
    buf.writeBigUInt64LE(18_357_751n, 25);
    ix.data = buf.toString("base64");
    expect(parseBitgetSwap(badMin, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "swap_min_out",
    });
  });

  it("refuses mismatched optional top-level mint/amount echoes in /quote and /swap", async () => {
    const quoteJson = structuredClone(loadFixture(FIXTURES, "quote-sol-usdc.constructed.json")) as {
      data: Record<string, unknown>;
    };
    quoteJson.data["fromAmount"] = "999";
    expect(parseBitgetQuote(quoteJson, REQ)).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "amount_mismatch",
    });

    const a = await accs();
    const swapJson = loadBgw();
    swapJson.data.toContract = USDT;
    expect(parseBitgetSwap(swapJson, REQ, a, "bgwaggregator")).toEqual({
      ok: false,
      status: "invalid_response",
      reason: "mint_mismatch",
    });
  });

  it("validates optional routePath connectivity and refuses disconnected, cyclic, or wrong-end routes", () => {
    expect(
      checkBitgetRoutePath(
        [
          { from_contract: WSOL, to_contract: USDT },
          { from_contract: USDT, to_contract: USDC },
        ],
        WSOL,
        USDC,
      ),
    ).toBeNull();

    // Split + merge DAG
    expect(
      checkBitgetRoutePath(
        [
          { from_contract: WSOL, to_contract: USDT },
          { from_contract: WSOL, to_contract: JUP },
          { from_contract: USDT, to_contract: USDC },
          { from_contract: JUP, to_contract: USDC },
        ],
        WSOL,
        USDC,
      ),
    ).toBeNull();

    expect(checkBitgetRoutePath([], WSOL, USDC)).toBe("route_empty");
    expect(checkBitgetRoutePath([{ from_contract: WSOL, to_contract: WSOL }], WSOL, USDC)).toBe(
      "route_self_loop",
    );
    expect(checkBitgetRoutePath([{ from_contract: USDT, to_contract: USDC }], WSOL, USDC)).toBe(
      "route_missing_start",
    );
    expect(checkBitgetRoutePath([{ from_contract: WSOL, to_contract: USDT }], WSOL, USDC)).toBe(
      "route_missing_end",
    );
    expect(
      checkBitgetRoutePath(
        [
          { from_contract: WSOL, to_contract: USDC },
          { from_contract: USDT, to_contract: JUP },
        ],
        WSOL,
        USDC,
      ),
    ).toBe("route_disconnected");
    expect(
      checkBitgetRoutePath(
        [
          { from_contract: WSOL, to_contract: USDT },
          { from_contract: USDT, to_contract: JUP },
          { from_contract: JUP, to_contract: USDT },
          { from_contract: USDT, to_contract: USDC },
        ],
        WSOL,
        USDC,
      ),
    ).toBe("route_cycle");
  });
});
