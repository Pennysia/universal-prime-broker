import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { mint, raw, U64_MAX, wallet } from "../model/amount";
import { base58Encode } from "../model/base58";
import type { QuoteRequest } from "../model/offer";
import { quoteKey } from "./quote-key";

const SOL = mint("So11111111111111111111111111111111111111112");
const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const BONK = mint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
const TAKER = wallet("11111111111111111111111111111111");

const base: QuoteRequest = {
  sell: SOL,
  buy: USDC,
  amount: raw("1000"),
  slippageBps: 50,
  taker: null,
};

const address = fc.uint8Array({ minLength: 32, maxLength: 32 }).map(base58Encode);
const requestArb: fc.Arbitrary<QuoteRequest> = fc.record({
  sell: address.map(mint),
  buy: address.map(mint),
  amount: fc.bigInt({ min: 1n, max: U64_MAX }).map((n) => raw(n)),
  slippageBps: fc.integer({ min: 1, max: 1000 }),
  taker: fc.option(address.map(wallet), { nil: null }),
});

describe("quoteKey", () => {
  it("equal requests give equal keys, whatever the property order", () => {
    const reordered: QuoteRequest = {
      taker: null,
      slippageBps: 50,
      amount: raw(1000n),
      buy: USDC,
      sell: SOL,
    };
    expect(quoteKey(reordered)).toBe(quoteKey(base));
  });

  it.each<[string, Partial<QuoteRequest>]>([
    ["sell", { sell: BONK }],
    ["buy", { buy: BONK }],
    ["amount", { amount: raw("1001") }],
    ["slippage", { slippageBps: 51 }],
    ["taker", { taker: TAKER }],
    ["direction", { sell: USDC, buy: SOL }],
  ])("a change of %s gives a new key", (_field, change) => {
    expect(quoteKey({ ...base, ...change })).not.toBe(quoteKey(base));
  });

  it("distinct requests never share a key", () => {
    fc.assert(
      fc.property(requestArb, requestArb, (a, b) => {
        const same =
          a.sell === b.sell &&
          a.buy === b.buy &&
          a.amount === b.amount &&
          a.slippageBps === b.slippageBps &&
          a.taker === b.taker;
        expect(quoteKey(a) === quoteKey(b)).toBe(same);
      }),
    );
  });
});
