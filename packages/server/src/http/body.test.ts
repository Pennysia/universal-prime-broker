import { describe, expect, it } from "vitest";
import { type BodyResult, isJsonContentType, readJsonBody } from "./body";

const URL_ = "http://api.test/api/v1/orders";
const JSON_TYPE = { "content-type": "application/json" };

type Body = string | Uint8Array | ReadableStream<Uint8Array>;

function post(body: Body, headers: Record<string, string> = JSON_TYPE): Request {
  return new Request(URL_, { method: "POST", body, headers, duplex: "half" } as RequestInit);
}

function reason(result: BodyResult): unknown {
  if (result.ok) throw new Error("expected a failure");
  expect(result.error.code).toBe("bad_request");
  return result.error.detail?.["reason"];
}

/** A stream that would never end, counting what the reader pulled. */
function endless(chunk: number): { stream: ReadableStream<Uint8Array>; pulled: () => number } {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += chunk;
      controller.enqueue(new Uint8Array(chunk).fill(0x20));
    },
  });
  return { stream, pulled: () => pulled };
}

describe("isJsonContentType", () => {
  it.each([
    ["application/json", true],
    ["application/json; charset=utf-8", true],
    ["Application/JSON;charset=UTF-8", true],
    ["application/json; charset=latin1", false],
    ["text/plain", false],
    ["application/x-www-form-urlencoded", false],
    ["multipart/form-data; boundary=x", false],
    ["application/jsonp", false],
  ])("%s → %s", (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected);
  });

  it("refuses a missing header", () => {
    expect(isJsonContentType(null)).toBe(false);
  });
});

describe("readJsonBody", () => {
  it("parses a JSON body within the cap", async () => {
    const result = await readJsonBody(post('{"wallet":"abc"}'), 64);
    expect(result).toEqual({ ok: true, value: { wallet: "abc" } });
  });

  it("refuses a wrong content type before reading", async () => {
    const request = post('{"a":1}', { "content-type": "text/plain" });
    expect(reason(await readJsonBody(request, 64))).toBe("content_type");
    expect(request.bodyUsed).toBe(false);
  });

  it("refuses a declared length above the cap without reading", async () => {
    const request = post("{}", { ...JSON_TYPE, "content-length": "1000000" });
    expect(reason(await readJsonBody(request, 64))).toBe("too_large");
    expect(request.bodyUsed).toBe(false);
  });

  it("stops an oversize stream early", async () => {
    const { stream, pulled } = endless(16);
    const result = await readJsonBody(post(stream), 100);
    expect(reason(result)).toBe("too_large");
    expect(pulled()).toBeLessThanOrEqual(100 + 16 * 3);
  });

  it.each([
    ["", "empty"],
    ["{", "json"],
    ["not json", "json"],
  ])("refuses %j as %s", async (body, expected) => {
    expect(reason(await readJsonBody(post(body), 64))).toBe(expected);
  });

  it("refuses invalid UTF-8", async () => {
    const bytes = new Uint8Array([0x22, 0xff, 0xfe, 0x22]);
    expect(reason(await readJsonBody(post(bytes), 64))).toBe("encoding");
  });

  it("refuses a malformed content-length", async () => {
    const request = post("{}", { ...JSON_TYPE, "content-length": "-1" });
    expect(reason(await readJsonBody(request, 64))).toBe("content_length");
  });
});
