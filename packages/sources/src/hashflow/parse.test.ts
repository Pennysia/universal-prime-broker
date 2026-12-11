import { mint, raw, wallet } from "@upb/core/model/amount";
import { loadFixture } from "@upb/testkit/fixtures";
import { describe, expect, it } from "vitest";
import { takerAccounts } from "../accounts";
import { onlyTakerSigns } from "../instruction";
import { parseMarketMakers, parsePriceLevels, parseRfqResponse } from "./parse";
import { buildTradeInstruction } from "./trade";

const FIXTURES = new URL("./fixtures/", import.meta.url);
const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = wallet("GKTjXZ6FdiWBdQdqBrwNNxq7GbskqzMRoGikXtSXBNjd");

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const rfqFixture = loadFixture(FIXTURES, "rfq-sol-usdc.docs.json") as {
  status: string;
  quotes: [{ quoteData: Record<string, unknown>; signature: string } & Record<string, unknown>];
};

describe("parseMarketMakers", () => {
  it("parses the documented schema fixture and deduplicates names", () => {
    const fixture = loadFixture(FIXTURES, "market-makers.docs.json");
    expect(parseMarketMakers(fixture)).toEqual({ ok: true, value: ["mm-alpha", "mm-beta"] });
    expect(parseMarketMakers({ marketMakers: ["mm-a", "mm-a", "mm-b"] })).toEqual({
      ok: true,
      value: ["mm-a", "mm-b"],
    });
  });

  it("refuses malformed market-maker responses", () => {
    expect(parseMarketMakers(null)).toMatchObject({ ok: false, status: "invalid_response" });
    expect(parseMarketMakers({ marketMakers: "mm-a" })).toMatchObject({
      ok: false,
      status: "invalid_response",
    });
    expect(parseMarketMakers({ marketMakers: ["bad name!"] })).toMatchObject({
      ok: false,
      status: "invalid_response",
    });
  });
});

describe("parsePriceLevels", () => {
  it("parses the documented schema fixture and filters to the requested pair", () => {
    const fixture = loadFixture(FIXTURES, "price-levels.docs.json");
    const parsed = parsePriceLevels(fixture, SOL, USDC);
    expect(parsed).toEqual({
      ok: true,
      value: [
        {
          maker: "mm-alpha",
          levels: [
            { q: "0.5", p: "150" },
            { q: "1.5", p: "150" },
            { q: "5", p: "149.5" },
          ],
        },
        {
          maker: "mm-beta",
          levels: [
            { q: "0", p: "150.25" },
            { q: "2", p: "150.25" },
            { q: "5", p: "149.8" },
          ],
        },
      ],
    });
  });

  it("maps status fail to no_route and refuses JSON numbers or wrong chain", () => {
    expect(parsePriceLevels({ status: "fail", error: "none" }, SOL, USDC)).toEqual({
      ok: false,
      status: "no_route",
      reason: "status_fail",
    });
    const badChain = clone(loadFixture(FIXTURES, "price-levels.docs.json")) as Record<
      string,
      unknown
    >;
    badChain["baseChain"] = { chainType: "evm", chainId: 1 };
    expect(parsePriceLevels(badChain, SOL, USDC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "chain",
    });

    const numericLevel = {
      status: "success",
      baseChain: { chainType: "solana", chainId: 1_000_001 },
      levels: {
        "mm-alpha": [
          {
            pair: { baseToken: SOL, quoteToken: USDC },
            levels: [{ q: 1.5, p: "150" }],
          },
        ],
      },
    };
    expect(parsePriceLevels(numericLevel, SOL, USDC)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "level_not_string",
    });
  });
});

describe("parseRfqResponse", () => {
  it("parses the documented schema fixture and builds one taker-only swap instruction", async () => {
    const parsed = parseRfqResponse(rfqFixture);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.value.baseToken).toBe(SOL);
    expect(parsed.value.quoteToken).toBe(USDC);
    expect(parsed.value.baseTokenAmount).toBe(1_000_000_000n);
    expect(parsed.value.quoteTokenAmount).toBe(150_250_000n);
    expect(parsed.value.recoveryId).toBe(1);
    expect(parsed.value.txid.length).toBe(32);
    expect(parsed.value.signature.length).toBe(64);
    expect(parsed.value.quoteExpirySec).toBe(1_796_956_860n);
    expect(parsed.value.expiresAt).toBe(1_796_956_860_000);

    const accounts = await takerAccounts(TAKER, SOL, USDC);
    if (accounts === null) throw new Error("reviewed mints");
    const ix = await buildTradeInstruction(
      {
        sell: parsed.value.baseToken,
        buy: parsed.value.quoteToken,
        pool: parsed.value.pool,
        txid: parsed.value.txid,
        tokenFromAmount: parsed.value.baseTokenAmount,
        tokenToAmount: parsed.value.quoteTokenAmount,
        quoteExpirySec: parsed.value.quoteExpirySec,
        signature: parsed.value.signature,
        recoveryId: parsed.value.recoveryId,
        effectiveTokenFromAmount: raw(1_000_000_000n),
      },
      accounts,
    );
    if (ix === null) throw new Error("expected trade ix");
    expect(onlyTakerSigns(ix, accounts.taker)).toBe(true);
  });

  it("reads u64 amounts above 2^53 as exact bigint from JSON strings and refuses JSON numbers", () => {
    const big = clone(rfqFixture);
    big.quotes[0].quoteData["baseTokenAmount"] = "18446744073709551615";
    big.quotes[0].quoteData["quoteTokenAmount"] = "9007199254740993";
    const parsed = parseRfqResponse(big);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.value.baseTokenAmount).toBe(18_446_744_073_709_551_615n);
    expect(parsed.value.quoteTokenAmount).toBe(9_007_199_254_740_993n);

    const numAmount = clone(rfqFixture);
    numAmount.quotes[0].quoteData["baseTokenAmount"] = 1_000_000_000;
    expect(parseRfqResponse(numAmount)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "amounts",
    });

    const numQuote = clone(rfqFixture);
    numQuote.quotes[0].quoteData["quoteTokenAmount"] = 150_250_000;
    expect(parseRfqResponse(numQuote)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "amounts",
    });
  });

  it("maps status fail, empty quotes, and split quotes to no_route", () => {
    expect(parseRfqResponse({ status: "fail", error: "No liquidity" })).toEqual({
      ok: false,
      status: "no_route",
      reason: "status_fail",
    });
    expect(parseRfqResponse({ status: "success", quotes: [] })).toEqual({
      ok: false,
      status: "no_route",
      reason: "no_quotes",
    });
    const split = clone(rfqFixture);
    split.quotes.push(clone(split.quotes[0]));
    expect(parseRfqResponse(split)).toEqual({
      ok: false,
      status: "no_route",
      reason: "split_quote",
    });
  });

  it("refuses platform fees, fee recipients, sponsors, and cross-chain or EVM fields", () => {
    for (const field of ["feesBps", "fee", "feeRecipient", "feeAmount"]) {
      const onObj = clone(rfqFixture);
      onObj.quotes[0][field] = field === "feesBps" ? 10 : "1";
      expect(parseRfqResponse(onObj)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: "platform_fee",
      });
      const onData = clone(rfqFixture);
      onData.quotes[0].quoteData[field] = field === "feesBps" ? 10 : "1";
      expect(parseRfqResponse(onData)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: "platform_fee",
      });
    }

    for (const field of ["sponsor", "feePayer"]) {
      const onObj = clone(rfqFixture);
      onObj.quotes[0][field] = TAKER;
      expect(parseRfqResponse(onObj)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: "sponsor",
      });
      const onData = clone(rfqFixture);
      onData.quotes[0].quoteData[field] = TAKER;
      expect(parseRfqResponse(onData)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: "sponsor",
      });
    }

    for (const field of ["xChainFeeEstimate", "targetContract", "calldata", "value"]) {
      const mutated = clone(rfqFixture);
      mutated.quotes[0][field] = "0x01";
      expect(parseRfqResponse(mutated)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: `forbidden_${field}`,
      });
    }

    for (const field of ["dstPool", "externalAccount", "dstExternalAccount"]) {
      const mutated = clone(rfqFixture);
      mutated.quotes[0].quoteData[field] = TAKER;
      expect(parseRfqResponse(mutated)).toMatchObject({
        ok: false,
        status: "invalid_response",
        reason: `forbidden_${field}`,
      });
    }
  });

  it("refuses effectiveTrader mismatch, non-Solana chain, bad hex, bad recoveryId, or bad expiry", () => {
    const sameEffective = clone(rfqFixture);
    sameEffective.quotes[0].quoteData["effectiveTrader"] = TAKER;
    expect(parseRfqResponse(sameEffective).ok).toBe(true);

    const otherEffective = clone(rfqFixture);
    otherEffective.quotes[0].quoteData["effectiveTrader"] =
      "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    expect(parseRfqResponse(otherEffective)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "effective_trader",
    });

    const wrongChain = clone(rfqFixture);
    wrongChain.quotes[0].quoteData["quoteChain"] = { chainType: "evm", chainId: 1 };
    expect(parseRfqResponse(wrongChain)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "chain",
    });

    const badTxid = clone(rfqFixture);
    badTxid.quotes[0].quoteData["txid"] = "0x1234";
    expect(parseRfqResponse(badTxid)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "txid",
    });

    const badSig = clone(rfqFixture);
    badSig.quotes[0].signature = `0x${"aa".repeat(64)}`;
    expect(parseRfqResponse(badSig)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "signature",
    });

    const badRecovery = clone(rfqFixture);
    badRecovery.quotes[0].signature = `${badRecovery.quotes[0].signature.slice(0, -2)}1b`;
    expect(parseRfqResponse(badRecovery)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "recovery_id",
    });

    const msExpiry = clone(rfqFixture);
    msExpiry.quotes[0].quoteData["quoteExpiry"] = 1_796_956_860_000;
    expect(parseRfqResponse(msExpiry)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "quote_expiry",
    });

    const floatExpiry = clone(rfqFixture);
    floatExpiry.quotes[0].quoteData["quoteExpiry"] = 1_796_956_860.5;
    expect(parseRfqResponse(floatExpiry)).toMatchObject({
      ok: false,
      status: "invalid_response",
      reason: "quote_expiry",
    });
  });
});
