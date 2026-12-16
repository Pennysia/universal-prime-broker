import { fixedClock } from "@upb/testkit/clock";
import { captureLog } from "@upb/testkit/log";
import { fakeTimers } from "@upb/testkit/timers";
import { describe, expect, it } from "vitest";
import {
  checkGeo,
  createGeoChecker,
  GEO_BLOCKED_MESSAGE,
  GEO_BLOCKED_STATUS,
  type GeoConfig,
  geoBlockedResponse,
  normalizeCountryCode,
} from "./geo";
import { json, SECURITY_HEADERS } from "./respond";
import { createRouter } from "./router";
import type { AnyRoute } from "./types";

const hdrs = (init: Record<string, string>) => new Headers(init);

const BASE_CONFIG: GeoConfig = {
  blockedCountries: ["CU", "IR", "KP"],
  trustedProxyHops: 1,
  trustedProxyCidrs: ["10.0.0.0/8", "fd00::/8"],
};

describe("normalizeCountryCode", () => {
  it.each([
    ["us", "US"],
    ["  kp ", "KP"],
    ["GB", "GB"],
  ])("normalizes %j to %s", (raw, expected) => {
    expect(normalizeCountryCode(raw)).toBe(expected);
  });

  it.each([null, "", "   ", "U", "USA", "T1", "12", "U$", "US,KP"])(
    "rejects invalid code %j",
    (raw) => {
      expect(normalizeCountryCode(raw)).toBeNull();
    },
  );
});

describe("checkGeo", () => {
  it("disables geoblocking when blockedCountries is empty", () => {
    const config: GeoConfig = {
      blockedCountries: [],
      trustedProxyHops: 1,
      trustedProxyCidrs: ["10.0.0.0/8"],
    };
    expect(checkGeo("127.0.0.1", hdrs({ "cf-ipcountry": "KP" }), config)).toEqual({
      ok: true,
      country: null,
    });
    expect(checkGeo("10.1.2.3", hdrs({ "x-country": "IR" }), config)).toEqual({
      ok: true,
      country: null,
    });
  });

  it("allows requests from non-blocked countries behind trusted proxies", () => {
    expect(checkGeo("127.0.0.1", hdrs({ "cf-ipcountry": "SG" }), BASE_CONFIG)).toEqual({
      ok: true,
      country: "SG",
    });
    expect(checkGeo("10.2.3.4", hdrs({ "x-vercel-ip-country": "de" }), BASE_CONFIG)).toEqual({
      ok: true,
      country: "DE",
    });
    expect(checkGeo("fd12::1", hdrs({ "x-country": "JP" }), BASE_CONFIG)).toEqual({
      ok: true,
      country: "JP",
    });
    expect(checkGeo("10.2.3.4", new Headers(), BASE_CONFIG)).toEqual({
      ok: true,
      country: null,
    });
  });

  it("blocks configured countries from loopback and trusted IPv4/IPv6 proxy CIDRs", () => {
    expect(checkGeo("127.0.0.1", hdrs({ "cf-ipcountry": "KP" }), BASE_CONFIG)).toEqual({
      ok: false,
      country: "KP",
    });
    expect(checkGeo("::1", hdrs({ "x-vercel-ip-country": "CU" }), BASE_CONFIG)).toEqual({
      ok: false,
      country: "CU",
    });
    expect(checkGeo("::ffff:127.0.0.1", hdrs({ "x-country": "IR" }), BASE_CONFIG)).toEqual({
      ok: false,
      country: "IR",
    });
    expect(checkGeo("10.9.8.7", hdrs({ "cf-ipcountry": "IR" }), BASE_CONFIG)).toEqual({
      ok: false,
      country: "IR",
    });
    expect(checkGeo("::ffff:10.9.8.7", hdrs({ "x-vercel-ip-country": "KP" }), BASE_CONFIG)).toEqual(
      {
        ok: false,
        country: "KP",
      },
    );
    expect(checkGeo("fd00::42", hdrs({ "x-country": "CU" }), BASE_CONFIG)).toEqual({
      ok: false,
      country: "CU",
    });
  });

  it("ignores spoofed country headers from untrusted peers or when trustedProxyHops is 0", () => {
    // Public internet peer attempting to spoof every country header.
    const spoofed = hdrs({
      "cf-ipcountry": "KP",
      "x-vercel-ip-country": "IR",
      "x-country": "CU",
    });
    expect(checkGeo("203.0.113.5", spoofed, BASE_CONFIG)).toEqual({ ok: true, country: null });
    expect(checkGeo("11.0.0.1", spoofed, BASE_CONFIG)).toEqual({ ok: true, country: null });
    expect(checkGeo("2001:db8::1", spoofed, BASE_CONFIG)).toEqual({ ok: true, country: null });
    expect(checkGeo("not-an-ip", spoofed, BASE_CONFIG)).toEqual({ ok: true, country: null });

    // Even loopback and configured CIDRs ignore headers when trustedProxyHops <= 0 or NaN.
    const noHops: GeoConfig = { ...BASE_CONFIG, trustedProxyHops: 0 };
    expect(checkGeo("127.0.0.1", spoofed, noHops)).toEqual({ ok: true, country: null });
    expect(checkGeo("10.1.2.3", spoofed, noHops)).toEqual({ ok: true, country: null });
    expect(
      checkGeo("127.0.0.1", spoofed, { ...BASE_CONFIG, trustedProxyHops: Number.NaN }),
    ).toEqual({ ok: true, country: null });
  });

  it("is case-insensitive for both header values and blockedCountries config", () => {
    const mixedConfig: GeoConfig = {
      blockedCountries: ["cu", " ir ", "Kp"],
      trustedProxyHops: 2,
      trustedProxyCidrs: ["10.0.0.0/8"],
    };
    expect(checkGeo("10.0.0.5", hdrs({ "cf-ipcountry": "cu" }), mixedConfig)).toEqual({
      ok: false,
      country: "CU",
    });
    expect(checkGeo("10.0.0.5", hdrs({ "x-vercel-ip-country": " Ir " }), mixedConfig)).toEqual({
      ok: false,
      country: "IR",
    });
    expect(checkGeo("10.0.0.5", hdrs({ "x-country": "kP" }), mixedConfig)).toEqual({
      ok: false,
      country: "KP",
    });
  });

  it("checks all country headers fail-closed so higher-precedence headers cannot shadow a block", () => {
    // Client spoofing cf-ipcountry: SG cannot bypass x-vercel-ip-country: KP or x-country: IR.
    expect(
      checkGeo(
        "10.0.0.1",
        hdrs({ "cf-ipcountry": "SG", "x-vercel-ip-country": "KP", "x-country": "IR" }),
        BASE_CONFIG,
      ),
    ).toEqual({ ok: false, country: "KP" });

    // Client spoofing malformed/pseudo cf-ipcountry (e.g. "T1") cannot bypass x-country: KP.
    expect(
      checkGeo("10.0.0.1", hdrs({ "cf-ipcountry": "T1", "x-country": "KP" }), BASE_CONFIG),
    ).toEqual({ ok: false, country: "KP" });

    // Client spoofing x-vercel-ip-country: SG cannot bypass x-country: IR.
    expect(
      checkGeo("10.0.0.1", hdrs({ "x-vercel-ip-country": "SG", "x-country": "IR" }), BASE_CONFIG),
    ).toEqual({ ok: false, country: "IR" });

    // Comma-joined repeated headers (e.g. proxy appends instead of overwriting) still fail closed.
    const repeated = new Headers();
    repeated.append("x-country", "SG");
    repeated.append("x-country", "KP");
    expect(checkGeo("10.0.0.1", repeated, BASE_CONFIG)).toEqual({ ok: false, country: "KP" });

    // When no header is blocked, returns the first valid normalized code in COUNTRY_HEADERS order.
    expect(
      checkGeo(
        "10.0.0.1",
        hdrs({ "cf-ipcountry": "SG", "x-vercel-ip-country": "DE", "x-country": "JP" }),
        BASE_CONFIG,
      ),
    ).toEqual({ ok: true, country: "SG" });
    expect(
      checkGeo("10.0.0.1", hdrs({ "cf-ipcountry": "T1", "x-country": "DE" }), BASE_CONFIG),
    ).toEqual({ ok: true, country: "DE" });
  });

  it.each([[["USA"]], [["CU,IR"]], [[""]], [["  "]], [["T1"]], [["12"]], [["CU", "USA"]]])(
    "throws RangeError on malformed blockedCountries %j",
    (blockedCountries) => {
      expect(() =>
        checkGeo("10.0.0.1", hdrs({ "cf-ipcountry": "KP" }), {
          ...BASE_CONFIG,
          blockedCountries,
        }),
      ).toThrow(RangeError);
      // Fails closed even when trustedProxyHops is 0 or peer is untrusted.
      expect(() =>
        checkGeo("203.0.113.5", hdrs({ "cf-ipcountry": "KP" }), {
          ...BASE_CONFIG,
          blockedCountries,
          trustedProxyHops: 0,
        }),
      ).toThrow(RangeError);
    },
  );
});

describe("createGeoChecker", () => {
  it("matches checkGeo behavior using pre-compiled CIDRs and blocked set", () => {
    const check = createGeoChecker(BASE_CONFIG);
    expect(check("10.1.2.3", hdrs({ "cf-ipcountry": "ir" }))).toEqual({
      ok: false,
      country: "IR",
    });
    expect(check("10.1.2.3", hdrs({ "cf-ipcountry": "SG", "x-country": "KP" }))).toEqual({
      ok: false,
      country: "KP",
    });
    expect(check("10.1.2.3", hdrs({ "cf-ipcountry": "T1", "x-vercel-ip-country": "CU" }))).toEqual({
      ok: false,
      country: "CU",
    });
    expect(check("10.1.2.3", hdrs({ "cf-ipcountry": "SG" }))).toEqual({
      ok: true,
      country: "SG",
    });
    expect(check("203.0.113.9", hdrs({ "cf-ipcountry": "IR" }))).toEqual({
      ok: true,
      country: null,
    });

    const disabled = createGeoChecker({ ...BASE_CONFIG, blockedCountries: [] });
    expect(disabled("127.0.0.1", hdrs({ "cf-ipcountry": "KP" }))).toEqual({
      ok: true,
      country: null,
    });

    const nanHops = createGeoChecker({ ...BASE_CONFIG, trustedProxyHops: Number.NaN });
    expect(nanHops("127.0.0.1", hdrs({ "cf-ipcountry": "KP" }))).toEqual({
      ok: true,
      country: null,
    });
  });

  it("throws RangeError eagerly on malformed blockedCountries", () => {
    expect(() => createGeoChecker({ ...BASE_CONFIG, blockedCountries: ["USA"] })).toThrow(
      RangeError,
    );
    expect(() => createGeoChecker({ ...BASE_CONFIG, blockedCountries: ["CU,IR"] })).toThrow(
      RangeError,
    );
    expect(() =>
      createGeoChecker({ ...BASE_CONFIG, blockedCountries: ["CU", "T1"], trustedProxyHops: 0 }),
    ).toThrow(RangeError);
  });
});

describe("geoBlockedResponse", () => {
  it("returns HTTP 451 unavailable JSON with security headers and no raw header leaks", async () => {
    const res = geoBlockedResponse();
    expect(res.status).toBe(GEO_BLOCKED_STATUS);
    expect(res.status).toBe(451);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
      expect(res.headers.get(header)).toBe(value);
    }

    const body = (await res.json()) as unknown;
    expect(body).toEqual({
      error: {
        code: "unavailable",
        message: GEO_BLOCKED_MESSAGE,
        detail: { reason: "geo_blocked" },
      },
    });
    const raw = JSON.stringify(body).toLowerCase();
    expect(raw).not.toContain("cf-ipcountry");
    expect(raw).not.toContain("x-vercel-ip-country");
    expect(raw).not.toContain("x-country");
  });

  it("enforces GEO_BLOCKED_COUNTRIES on Perps preview and order routes while allowing read-only markets", async () => {
    const ok = async () => json({ ok: true });
    const limit = { perClient: { perMinute: 60, burst: 10 } };
    const base = {
      access: "public" as const,
      limit,
      cache: "no-store" as const,
      deadlineMs: 5_000,
      handler: ok,
    };
    const routes: AnyRoute[] = [
      { method: "POST", path: "/api/v1/perps/preview", ...base },
      { method: "POST", path: "/api/v1/perps/orders/build", ...base },
      { method: "GET", path: "/api/v1/perps/markets", ...base },
    ];
    const router = createRouter({
      routes,
      clock: fixedClock(0),
      log: captureLog(),
      timers: fakeTimers(),
      random: (n) => new Uint8Array(n).fill(1),
      internalToken: null,
      geoBlockedCountries: ["KP"],
      trustedProxyHops: 1,
      trustedProxyCidrs: ["127.0.0.1/32"],
    });
    const conn = { peer: "127.0.0.1" };
    const hdr = { "content-type": "application/json", "cf-ipcountry": "KP" };
    const r1 = await router.fetch(
      new Request("http://api.test/api/v1/perps/preview", {
        method: "POST",
        headers: hdr,
        body: "{}",
      }),
      conn,
    );
    expect(r1.status).toBe(451);
    const r2 = await router.fetch(
      new Request("http://api.test/api/v1/perps/orders/build", {
        method: "POST",
        headers: hdr,
        body: "{}",
      }),
      conn,
    );
    expect(r2.status).toBe(451);
    const r3 = await router.fetch(
      new Request("http://api.test/api/v1/perps/markets", { headers: { "cf-ipcountry": "KP" } }),
      conn,
    );
    expect(r3.status).toBe(200);
  });
});
