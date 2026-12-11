import { unixMs } from "@upb/core/model/amount";
import type { Secret } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import { type OkxCredentials, okxAuthHeaders, okxPrehash, okxSign, okxTimestamp } from "./sign";

const secret = (value: string): Secret => ({
  reveal: () => value,
  toString: () => "***",
  toJSON: () => "***",
});

// Timestamp from the OKX auth documentation example: 2020-12-08T09:08:57.715Z
const FIXED_TS = "2020-12-08T09:08:57.715Z";
const FIXED_MS = unixMs(Date.parse(FIXED_TS));
const TEST_SECRET = secret("test-secret-for-okx-signing");

const CREDS: OkxCredentials = {
  key: secret("test-api-key"),
  secret: TEST_SECRET,
  passphrase: secret("test-passphrase"),
  project: null,
};

async function webCryptoHmacBase64(keyText: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(keyText),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Buffer.from(sig).toString("base64");
}

describe("okxSign", () => {
  it("formats UTC ISO-8601 timestamps with milliseconds", () => {
    expect(okxTimestamp(FIXED_MS)).toBe(FIXED_TS);
  });

  it("matches the worked GET vector (including query string) and WebCrypto HMAC-SHA256", async () => {
    const pathWithQuery = "/api/v6/dex/aggregator/quote?chainIndex=501&amount=100000";
    const expectedPrehash = `${FIXED_TS}GET${pathWithQuery}`;
    expect(okxPrehash(FIXED_TS, "GET", pathWithQuery)).toBe(expectedPrehash);

    // Worked vector computed independently via OpenSSL and Python hmac+hashlib.
    const expected = "uBvX2mnnsEW0lwHyGp6niN1wDQXNDXvmOiekVUYfiEA=";
    const actual = okxSign(TEST_SECRET, FIXED_TS, "GET", pathWithQuery);
    expect(actual).toBe(expected);
    expect(actual).toBe(await webCryptoHmacBase64("test-secret-for-okx-signing", expectedPrehash));
  });

  it("matches the worked POST vector with a raw JSON body", async () => {
    const path = "/api/v6/dex/aggregator/swap";
    const body = '{"chainIndex":"501"}';
    const expectedPrehash = `${FIXED_TS}POST${path}${body}`;
    expect(okxPrehash(FIXED_TS, "POST", path, body)).toBe(expectedPrehash);

    const expected = "wG+yt9/7Yh67SURtElX9M6+zDZKKmqQKsKq2sUrmG1o=";
    const actual = okxSign(TEST_SECRET, FIXED_TS, "POST", path, body);
    expect(actual).toBe(expected);
    expect(actual).toBe(await webCryptoHmacBase64("test-secret-for-okx-signing", expectedPrehash));
  });

  it("binds the query string, timestamp, and method into the signature", () => {
    const base = okxSign(TEST_SECRET, FIXED_TS, "GET", "/api/v6/dex/aggregator/quote?amount=100");
    const otherQuery = okxSign(
      TEST_SECRET,
      FIXED_TS,
      "GET",
      "/api/v6/dex/aggregator/quote?amount=101",
    );
    const noQuery = okxSign(TEST_SECRET, FIXED_TS, "GET", "/api/v6/dex/aggregator/quote");
    const otherTime = okxSign(
      TEST_SECRET,
      "2020-12-08T09:08:58.715Z",
      "GET",
      "/api/v6/dex/aggregator/quote?amount=100",
    );
    const otherMethod = okxSign(
      TEST_SECRET,
      FIXED_TS,
      "POST",
      "/api/v6/dex/aggregator/quote?amount=100",
    );
    expect(new Set([base, otherQuery, noQuery, otherTime, otherMethod]).size).toBe(5);
  });
});

describe("okxAuthHeaders", () => {
  it("builds the four required OK-ACCESS-* headers and omits project when null", () => {
    const headers = okxAuthHeaders(CREDS, {
      method: "GET",
      pathWithQuery: "/api/v6/dex/aggregator/quote?chainIndex=501&amount=100000",
      now: FIXED_MS,
    });
    expect(headers).toEqual({
      "OK-ACCESS-KEY": "test-api-key",
      "OK-ACCESS-SIGN": "uBvX2mnnsEW0lwHyGp6niN1wDQXNDXvmOiekVUYfiEA=",
      "OK-ACCESS-TIMESTAMP": FIXED_TS,
      "OK-ACCESS-PASSPHRASE": "test-passphrase",
    });
    expect("OK-ACCESS-PROJECT" in headers).toBe(false);
  });

  it("includes OK-ACCESS-PROJECT only when a non-empty project id is configured", () => {
    const withProject = okxAuthHeaders(
      { ...CREDS, project: "proj-123" },
      { method: "GET", pathWithQuery: "/api/v6/dex/aggregator/quote", now: FIXED_MS },
    );
    expect(withProject["OK-ACCESS-PROJECT"]).toBe("proj-123");

    const blankProject = okxAuthHeaders(
      { ...CREDS, project: "" },
      { method: "GET", pathWithQuery: "/api/v6/dex/aggregator/quote", now: FIXED_MS },
    );
    expect("OK-ACCESS-PROJECT" in blankProject).toBe(false);
  });
});
