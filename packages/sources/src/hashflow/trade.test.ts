import { address } from "@solana/kit";
import { mint, raw, wallet } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { hexBytes, onlyTakerSigns, readU64 } from "../instruction";
import { HASHFLOW_PROGRAM, TRADE_ACCOUNTS, TRADE_DATA } from "./program";
import {
  buildTradeInstruction,
  deriveTradeReceipt,
  deriveTradeRentPayer,
  encodeTradeData,
  isSplTokenPair,
} from "./trade";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const SOL = mint("So11111111111111111111111111111111111111112");

interface CapturedTrade {
  signature: string;
  program: string;
  accounts: string[];
  dataHex: string;
}

const captured = loadFixture(FIXTURES, "trade-usdc-sol.capture-2026-12-11.json") as CapturedTrade;
const capturedData = hexBytes(captured.dataHex);

describe("hashflow trade instruction encoder", () => {
  it("rebuilds the captured mainnet USDC → SOL trade byte for byte (data and all 14 accounts)", async () => {
    const taker = wallet(captured.accounts[TRADE_ACCOUNTS.payer] ?? "");
    const sell = mint(captured.accounts[TRADE_ACCOUNTS.tokenFromMint] ?? "");
    const buy = mint(captured.accounts[TRADE_ACCOUNTS.tokenToMint] ?? "");
    const pool = address(captured.accounts[TRADE_ACCOUNTS.pool] ?? "");
    const accounts = await takerAccounts(taker, sell, buy);
    if (accounts === null) throw new Error("reviewed mints");

    const txid = capturedData.subarray(TRADE_DATA.txid, TRADE_DATA.tokenFromAmount);
    const sig = capturedData.subarray(TRADE_DATA.signature, TRADE_DATA.recoveryId);
    const recoveryId = capturedData[TRADE_DATA.recoveryId] as 0 | 1;

    const ix = await buildTradeInstruction(
      {
        sell,
        buy,
        pool,
        txid,
        tokenFromAmount: raw(233_156n),
        tokenToAmount: raw(3_040_372n),
        quoteExpirySec: 1_794_622_203n,
        signature: sig,
        recoveryId,
        effectiveTokenFromAmount: raw(233_156n),
      },
      accounts,
    );
    if (ix === null) throw new Error("expected SPL token trade ix");

    expect(ix.programAddress).toBe(HASHFLOW_PROGRAM);
    expect(ix.programAddress).toBe(captured.program);
    expect(ix.data.length).toBe(TRADE_DATA.length);
    expect(Buffer.from(ix.data).toString("hex")).toBe(captured.dataHex);
    expect(ix.accounts.map((a) => String(a.address))).toEqual(captured.accounts);
    expect(ix.accounts.map((a) => a.role)).toEqual([
      "ws",
      "rs",
      "r",
      "r",
      "r",
      "w",
      "w",
      "w",
      "w",
      "w",
      "w",
      "r",
      "r",
      "r",
    ]);
    expect(onlyTakerSigns(ix, accounts.taker)).toBe(true);
  });

  it("derives the on-chain trade_receipt and trade_rent_payer PDAs", async () => {
    const txid = capturedData.subarray(TRADE_DATA.txid, TRADE_DATA.tokenFromAmount);
    expect(await deriveTradeReceipt(txid)).toBe(captured.accounts[TRADE_ACCOUNTS.tradeReceipt]);
    expect(await deriveTradeRentPayer()).toBe("7sYkgBLo6FySPZWdH6UuNHyzTmM5R7W5SCAxHsMXbqeX");
    await expect(deriveTradeReceipt(new Uint8Array(31))).rejects.toThrow(/32 bytes/);
  });

  it("encodes pro-rated effectiveTokenFromAmount with minTokenFromAmount = 0", () => {
    const data = encodeTradeData({
      txid: new Uint8Array(32).fill(0xaa),
      tokenFromAmount: raw(1_000_000n),
      tokenToAmount: raw(5_000_000n),
      quoteExpirySec: 1_796_956_860n,
      signature: new Uint8Array(64).fill(0xbb),
      recoveryId: 0,
      effectiveTokenFromAmount: raw(400_000n),
    });
    expect(data.length).toBe(145);
    expect(readU64(data, TRADE_DATA.tokenFromAmount)).toBe(1_000_000n);
    expect(readU64(data, TRADE_DATA.tokenToAmount)).toBe(5_000_000n);
    expect(readU64(data, TRADE_DATA.quoteExpiry)).toBe(1_796_956_860n);
    expect(data[TRADE_DATA.recoveryId]).toBe(0);
    expect(readU64(data, TRADE_DATA.minTokenFromAmount)).toBe(0n);
    expect(readU64(data, TRADE_DATA.effectiveTokenFromAmount)).toBe(400_000n);
  });

  it("refuses malformed inputs and non-SPL-Token mints", async () => {
    const base = {
      txid: new Uint8Array(32),
      tokenFromAmount: raw(1_000n),
      tokenToAmount: raw(2_000n),
      quoteExpirySec: 1_796_956_860n,
      signature: new Uint8Array(64),
      recoveryId: 1 as const,
      effectiveTokenFromAmount: raw(1_000n),
    };
    expect(() => encodeTradeData({ ...base, txid: new Uint8Array(31) })).toThrow(/txid/);
    expect(() => encodeTradeData({ ...base, signature: new Uint8Array(65) })).toThrow(/signature/);
    expect(() => encodeTradeData({ ...base, recoveryId: 27 as 0 })).toThrow(/recoveryId/);
    expect(() => encodeTradeData({ ...base, effectiveTokenFromAmount: raw(1_001n) })).toThrow(
      /exceeds/,
    );
    expect(() => encodeTradeData({ ...base, effectiveTokenFromAmount: raw(0n) })).toThrow(
      /positive/,
    );
    expect(() => encodeTradeData({ ...base, tokenToAmount: raw(0n) })).toThrow(/positive/);

    expect(isSplTokenPair(USDC, SOL)).toBe(true);
    const unreviewed = mint("11111111111111111111111111111112");
    expect(isSplTokenPair(unreviewed, SOL)).toBe(false);
    const taker = wallet(captured.accounts[0] ?? "");
    const accounts = await takerAccounts(taker, USDC, SOL);
    if (accounts === null) throw new Error("reviewed mints");
    expect(
      await buildTradeInstruction(
        {
          ...base,
          sell: unreviewed,
          buy: SOL,
          pool: address(captured.accounts[TRADE_ACCOUNTS.pool] ?? ""),
        },
        accounts,
      ),
    ).toBeNull();
  });
});
