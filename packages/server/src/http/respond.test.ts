import { ApiError, ERRORS, type ErrorCode } from "@upb/core/model/errors";
import { describe, expect, it } from "vitest";
import {
  cacheControl,
  ERROR_MESSAGES,
  error,
  errorOf,
  HSTS_HEADER,
  json,
  MAX_DETAIL_CHARS,
  SECURITY_HEADERS,
  withSecurityHeaders,
} from "./respond";

function expectSecurityHeaders(response: Response): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    expect(response.headers.get(name), name).toBe(value);
  }
}

describe("json", () => {
  it("sends JSON with every security header and no-store by default", async () => {
    const response = json({ ok: true });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectSecurityHeaders(response);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("uses the route's cache policy", () => {
    const response = json({}, 200, { maxAgeS: 3600, swrS: 60 });
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=3600, stale-while-revalidate=60",
    );
    expect(cacheControl({ maxAgeS: 30, swrS: 0 })).toBe("public, max-age=30");
  });

  it("encodes bigints as exact decimal strings", async () => {
    const big = 2n ** 64n - 1n;
    const response = json({ amount: big, nested: [1n] });
    expect(await response.text()).toBe('{"amount":"18446744073709551615","nested":["1"]}');
  });

  it("keeps a handler's own header values but fills the missing ones", () => {
    const headers = withSecurityHeaders(new Headers({ "x-frame-options": "SAMEORIGIN" }));
    expect(headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("strict-transport-security")).toBeNull();
  });

  it("adds Strict-Transport-Security only in production and keeps an existing value", () => {
    const prod = withSecurityHeaders(new Headers(), { production: true });
    expect(prod.get("strict-transport-security")).toBe(HSTS_HEADER);
    const dev = withSecurityHeaders(new Headers(), { production: false });
    expect(dev.get("strict-transport-security")).toBeNull();
    const custom = withSecurityHeaders(new Headers({ "strict-transport-security": "max-age=60" }), {
      production: true,
    });
    expect(custom.get("strict-transport-security")).toBe("max-age=60");
  });
});

describe("error", () => {
  it("has a message for every code in the catalogue", () => {
    for (const code of Object.keys(ERRORS) as ErrorCode[]) {
      expect(ERROR_MESSAGES[code].length, code).toBeGreaterThan(0);
    }
  });

  it("sends the envelope with the catalogue status, no-store and security headers", async () => {
    const response = error(new ApiError("rate_limited", "bucket empty"), { "retry-after": "3" });
    expect(response.status).toBe(429);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("retry-after")).toBe("3");
    expectSecurityHeaders(response);
    expect(await response.json()).toEqual({
      error: { code: "rate_limited", message: ERROR_MESSAGES.rate_limited },
    });
  });

  it("never echoes the thrown message (provider text)", async () => {
    const providerText = "upstream said: internal pool 7xKX… exploded at node rpc-3";
    const response = error(new ApiError("upstream_unavailable", providerText));
    const text = await response.text();
    expect(response.status).toBe(502);
    expect(text).not.toContain("exploded");
    expect(text).toContain(ERROR_MESSAGES.upstream_unavailable);
  });

  it("passes a typed detail through, cutting long strings", async () => {
    const long = "x".repeat(MAX_DETAIL_CHARS + 50);
    const response = errorOf("bad_request", { field: "amount", note: long, n: 3, ok: null });
    const body = (await response.json()) as { error: { detail: Record<string, unknown> } };
    expect(body.error.detail["field"]).toBe("amount");
    expect(body.error.detail["n"]).toBe(3);
    expect(body.error.detail["ok"]).toBeNull();
    expect(String(body.error.detail["note"]).length).toBe(MAX_DETAIL_CHARS + 1);
  });
});
