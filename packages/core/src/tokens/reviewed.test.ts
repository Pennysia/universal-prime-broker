import { describe, expect, it } from "vitest";
import { parseWire } from "../contract/codec";
import { TokenListSchema } from "../contract/tokens";
import { isAddress, MAX_DECIMALS, mint } from "../model/amount";
import { REVIEWED_TOKENS, reviewedToken } from "./reviewed";
import data from "./reviewed.json";

const EXPECTED = [
  "SOL",
  "USDC",
  "USDT",
  "JUP",
  "BONK",
  "WIF",
  "JTO",
  "PYTH",
  "RAY",
  "mSOL",
  "ORCA",
  "KMNO",
  "MPLX",
  "MET",
  "DBR",
  "ORE",
  "PUMP",
  "PYUSD",
  "USDG",
  "USD1",
  "USDS",
  "EURC",
  "cbBTC",
  "WBTC",
  "ETH",
  "ZEC",
  "HYPE",
  "JitoSOL",
  "JupSOL",
  "BNSOL",
  "dSOL",
  "INF",
  "bSOL",
  "TRUMP",
  "PENGU",
  "FARTCOIN",
  "AAPLx",
  "MSFTx",
  "GOOGLx",
  "AMZNx",
  "NVDAx",
  "METAx",
  "TSLAx",
  "SPYx",
  "QQQx",
  "CRCLx",
  "MSTRx",
  "GMEx",
  "JLP",
  "GLDx",
  "CASH",
  "JupUSD",
  "PSOL",
  "bbSOL",
  "hSOL",
  "BP",
  "SKR",
  "ARC",
  "USELESS",
  "jellyjelly",
  "SPCX",
  "TTWO",
  "NVDA",
  "TSLA",
  "AMZN",
  "AMD",
  "SKHY",
];

describe("reviewed token list", () => {
  it("parses with the wire schema", () => {
    expect(parseWire(TokenListSchema, { tokens: data }).ok).toBe(true);
  });

  it("lists the reviewed tokens in order", () => {
    expect(REVIEWED_TOKENS.map((t) => t.symbol)).toEqual(EXPECTED);
  });

  it("has unique, valid base58 mints and pools", () => {
    const mints = REVIEWED_TOKENS.map((t) => t.mint);
    expect(new Set(mints).size).toBe(mints.length);
    for (const token of REVIEWED_TOKENS) {
      expect(isAddress(token.mint)).toBe(true);
      expect(token.referencePool !== null && isAddress(token.referencePool)).toBe(true);
    }
  });

  it("has decimals within 0..18 and a known token program", () => {
    for (const token of REVIEWED_TOKENS) {
      expect(token.decimals).toBeGreaterThanOrEqual(0);
      expect(token.decimals).toBeLessThanOrEqual(MAX_DECIMALS);
      expect(["spl-token", "token-2022"]).toContain(token.program);
    }
  });

  it("only links logos the web's CSP allows", () => {
    for (const token of REVIEWED_TOKENS) {
      if (token.logoUrl !== null) {
        expect(new URL(token.logoUrl).hostname).toBe("coin-images.coingecko.com");
      }
    }
  });

  it("looks tokens up by mint and freezes them", () => {
    const usdc = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    expect(reviewedToken(usdc)?.symbol).toBe("USDC");
    expect(reviewedToken(mint("11111111111111111111111111111111"))).toBeNull();
    expect(Object.isFrozen(REVIEWED_TOKENS)).toBe(true);
    expect(Object.isFrozen(REVIEWED_TOKENS[0])).toBe(true);
  });
});
