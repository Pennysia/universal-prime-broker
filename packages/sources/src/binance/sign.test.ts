import { unixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import { binanceAuthHeaders, binancePrehash, binanceSign, binanceTimestamp } from "./sign";

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

const TEST_KEY = secret("test-binance-api-key");
const TEST_SECRET = secret("test-binance-secret-vector");

describe("Binance Web3 API request signing", () => {
  it("formats X-OC-TIMESTAMP as UTC ISO-8601 with milliseconds", () => {
    const ms = Date.parse("2026-05-11T10:08:57.715Z");
    expect(binanceTimestamp(unixMs(ms))).toBe("2026-05-11T10:08:57.715Z");
  });

  it("matches independently computed HMAC-SHA256 Base64 vectors for /build GET and POST", () => {
    // Vectors computed independently with Python hashlib/hmac matching the docs' example.
    const chainPath = "/build/api/v1/dex/aggregator/supported/chain";
    expect(binancePrehash("2026-05-11T10:08:57.715Z", "GET", chainPath)).toBe(
      `2026-05-11T10:08:57.715ZGET${chainPath}`,
    );
    expect(binanceSign(TEST_SECRET, "2026-05-11T10:08:57.715Z", "GET", chainPath)).toBe(
      "SdBScbA7Akf755XComY6rCoY7M50jL72qDctf9gIKiM=",
    );

    const quotePath =
      "/build/api/v1/dex/aggregator/quote?binanceChainId=CT_501&amount=100000000&fromTokenAddress=So11111111111111111111111111111111111111112&toTokenAddress=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    expect(binanceSign(TEST_SECRET, "2026-12-11T12:00:00.123Z", "GET", quotePath)).toBe(
      "wH0uLzACy2jOYM8SiZlRJpMtzEY0zYs+xaUAP1z0ryk=",
    );

    const postPath = "/build/api/v1/dex/aggregator/order";
    const postBody = '{"quoteId":"q-123"}';
    expect(binancePrehash("2026-12-11T12:00:00.123Z", "POST", postPath, postBody)).toBe(
      `2026-12-11T12:00:00.123ZPOST${postPath}${postBody}`,
    );
    expect(binanceSign(TEST_SECRET, "2026-12-11T12:00:00.123Z", "POST", postPath, postBody)).toBe(
      "o0Jf6JXFJwGlKZM9GhK5kjTkUoDDmZNcsnb8VnTShSU=",
    );
  });

  it("refuses any path missing the mandatory /build/ prefix", () => {
    expect(() =>
      binancePrehash("2026-12-11T12:00:00.123Z", "GET", "/api/v1/dex/aggregator/quote"),
    ).toThrow(/\/build\//);
    expect(() => binanceSign(TEST_SECRET, "2026-12-11T12:00:00.123Z", "GET", "/build")).toThrow(
      /\/build\//,
    );
  });

  it("builds X-OC-* headers with explicit or generated unique nonces", () => {
    const now = unixMs(Date.parse("2026-12-11T12:00:00.123Z"));
    const pathWithQuery =
      "/build/api/v1/dex/aggregator/quote?binanceChainId=CT_501&amount=100000000&fromTokenAddress=So11111111111111111111111111111111111111112&toTokenAddress=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

    const headers = binanceAuthHeaders(
      { key: TEST_KEY, secret: TEST_SECRET },
      { method: "GET", pathWithQuery, now, nonce: "fixed-nonce-001" },
    );
    expect(headers).toEqual({
      "X-OC-APIKEY": "test-binance-api-key",
      "X-OC-TIMESTAMP": "2026-12-11T12:00:00.123Z",
      "X-OC-NONCE": "fixed-nonce-001",
      "X-OC-SIGN": "wH0uLzACy2jOYM8SiZlRJpMtzEY0zYs+xaUAP1z0ryk=",
    });

    // Two identical requests in the same millisecond get distinct generated nonces (avoids 40103).
    const a = binanceAuthHeaders(
      { key: TEST_KEY, secret: TEST_SECRET },
      { method: "GET", pathWithQuery, now },
    );
    const b = binanceAuthHeaders(
      { key: TEST_KEY, secret: TEST_SECRET },
      { method: "GET", pathWithQuery, now },
    );
    expect(a["X-OC-NONCE"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(b["X-OC-NONCE"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(a["X-OC-NONCE"]).not.toBe(b["X-OC-NONCE"]);
    expect(a["X-OC-SIGN"]).toBe(b["X-OC-SIGN"]);
  });

  it("refuses a blank explicit nonce", () => {
    const now = unixMs(Date.parse("2026-12-11T12:00:00.123Z"));
    expect(() =>
      binanceAuthHeaders(
        { key: TEST_KEY, secret: TEST_SECRET },
        { method: "GET", pathWithQuery: "/build/api/v1/dex/aggregator/quote", now, nonce: "   " },
      ),
    ).toThrow(/nonce/);
  });
});
