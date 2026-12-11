import { unixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import {
  type BitgetCredentials,
  bitgetAuthHeaders,
  bitgetSign,
  bitgetSignPayload,
  bitgetTimestamp,
} from "./sign";

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

function creds(key = "test-api-key", sec = "test-api-secret"): BitgetCredentials {
  return { key: secret(key), secret: secret(sec) };
}

describe("bitget signing", () => {
  it("formats unix millisecond timestamps", () => {
    expect(bitgetTimestamp(unixMs(1_733_366_175_000))).toBe("1733366175000");
  });

  it("matches the worked HMAC-SHA256 vector from Bitget's authentication docs example", () => {
    // Inputs from https://web3.bitget.com/en/docs/authentication (Java example, 2026-12-11),
    // independently verified with Python hmac/hashlib/base64.
    const payload = bitgetSignPayload({
      apiPath: "/test",
      body: '{"body":"test"}',
      query: { key2: "val2", key1: "val1" },
      apiKey: "123456",
      timestamp: "1733366175000",
    });
    expect(payload).toBe(
      '{"apiPath":"/test","body":"{\\"body\\":\\"test\\"}","key1":"val1","key2":"val2","x-api-key":"123456","x-api-timestamp":"1733366175000"}',
    );
    expect(bitgetSign(secret("7890"), payload)).toBe(
      "1cDOTjA9a7sPi6a4i3Dku4uMQItYILeBt2XJa7MGXxI=",
    );

    const headers = bitgetAuthHeaders(creds("123456", "7890"), {
      apiPath: "/test",
      body: '{"body":"test"}',
      query: { key2: "val2", key1: "val1" },
      now: unixMs(1_733_366_175_000),
    });
    expect(headers).toEqual({
      "x-api-key": "123456",
      "x-api-timestamp": "1733366175000",
      "x-api-signature": "1cDOTjA9a7sPi6a4i3Dku4uMQItYILeBt2XJa7MGXxI=",
    });
  });

  it("matches the worked HMAC-SHA256 vector for POST /bgw-pro/swapx/pro/quote without query", () => {
    const body =
      '{"fromChain":"sol","toChain":"sol","fromContract":"So11111111111111111111111111111111111111112","toContract":"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v","fromAmount":"100000000","amountUnit":"wei","feeRate":0,"solTxVersion":"v0","solMaxAccounts":"36"}';
    const headers = bitgetAuthHeaders(creds(), {
      apiPath: "/bgw-pro/swapx/pro/quote",
      body,
      now: unixMs(1_765_450_000_000),
    });
    expect(headers).toEqual({
      "x-api-key": "test-api-key",
      "x-api-timestamp": "1765450000000",
      "x-api-signature": "PjHeXoIN64jLa3VrXZvTD75I3j1UW6bpfTDxF2SebVQ=",
    });
  });

  it("sorts query keys strictly lexicographically even for numeric-like keys", () => {
    const payload = bitgetSignPayload({
      apiPath: "/p",
      body: "",
      query: { "2": "two", "10": "ten", a: "alpha", Z: "zee" },
      apiKey: "k",
      timestamp: "1",
    });
    expect(payload).toBe(
      '{"10":"ten","2":"two","Z":"zee","a":"alpha","apiPath":"/p","body":"","x-api-key":"k","x-api-timestamp":"1"}',
    );
  });

  it("preserves exact raw body bytes without re-sorting JSON keys inside body", () => {
    const bodyA = '{"b":2,"a":1}';
    const bodyB = '{"a":1,"b":2}';
    const hA = bitgetAuthHeaders(creds(), {
      apiPath: "/bgw-pro/swapx/pro/quote",
      body: bodyA,
      now: unixMs(1_765_450_000_000),
    });
    const hB = bitgetAuthHeaders(creds(), {
      apiPath: "/bgw-pro/swapx/pro/quote",
      body: bodyB,
      now: unixMs(1_765_450_000_000),
    });
    expect(hA["x-api-signature"]).not.toBe(hB["x-api-signature"]);
  });

  it("changes the signature whenever any signed input changes", () => {
    const base = {
      apiPath: "/bgw-pro/swapx/pro/swap",
      body: '{"fromAmount":"1"}',
      now: unixMs(1_765_450_000_000),
    };
    const sig0 = bitgetAuthHeaders(creds("k1", "s1"), base)["x-api-signature"];
    expect(bitgetAuthHeaders(creds("k2", "s1"), base)["x-api-signature"]).not.toBe(sig0);
    expect(bitgetAuthHeaders(creds("k1", "s2"), base)["x-api-signature"]).not.toBe(sig0);
    expect(
      bitgetAuthHeaders(creds("k1", "s1"), { ...base, apiPath: "/bgw-pro/swapx/pro/quote" })[
        "x-api-signature"
      ],
    ).not.toBe(sig0);
    expect(
      bitgetAuthHeaders(creds("k1", "s1"), { ...base, now: unixMs(1_765_450_000_001) })[
        "x-api-signature"
      ],
    ).not.toBe(sig0);
  });

  it("refuses query keys that collide with reserved signature fields", () => {
    expect(() =>
      bitgetSignPayload({
        apiPath: "/p",
        body: "",
        query: { apiPath: "/evil" },
        apiKey: "k",
        timestamp: "1",
      }),
    ).toThrow(/reserved field/);
  });
});
