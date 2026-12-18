import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../proxy";
import { buildCsp, CHART_FRAME_HOSTS, IMAGE_HOSTS, newNonce, stripForwarding } from "./csp";

const NONCE = "AAECAwQFBgcICQoLDA0ODw==";

function directive(csp: string, name: string): string[] {
  const found = csp.split("; ").find((d) => d.split(" ")[0] === name);
  return found === undefined ? [] : found.split(" ").slice(1);
}

describe("buildCsp", () => {
  it.each([false, true])("keeps scripts nonce-only (dev=%s)", (dev) => {
    const script = directive(buildCsp(NONCE, dev), "script-src");
    expect(script).toContain(`'nonce-${NONCE}'`);
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script.some((source) => source.startsWith("http") || source === "*")).toBe(false);
  });

  it("has zero exceptions in production", () => {
    const csp = buildCsp(NONCE, false);
    expect(csp).not.toContain("unsafe");
    expect(csp).not.toContain("ws:");
    expect(directive(csp, "style-src")).toEqual(["'self'", `'nonce-${NONCE}'`]);
    expect(directive(csp, "connect-src")).toEqual(["'self'"]);
    expect(directive(csp, "worker-src")).toEqual(["'self'"]);
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("adds eval, local websockets and inline styles only in development", () => {
    const csp = buildCsp(NONCE, true);
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "ws://localhost:*",
      "ws://127.0.0.1:*",
    ]);
    expect(directive(csp, "style-src")).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it.each([false, true])("pins the exact image hosts and locks framing (dev=%s)", (dev) => {
    const csp = buildCsp(NONCE, dev);
    expect(directive(csp, "img-src")).toEqual(["'self'", "data:", ...IMAGE_HOSTS]);
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'none'"]);
  });

  it("refuses a nonce that could inject a directive", () => {
    expect(() => buildCsp("abc'; script-src *", false)).toThrow(RangeError);
    expect(() => buildCsp("short", false)).toThrow(RangeError);
  });

  it("makes 128-bit base64 nonces", () => {
    expect(newNonce((bytes) => bytes.fill(255))).toBe("/////////////////////w==");
    const csp = buildCsp(
      newNonce((bytes) => bytes.fill(7)),
      false,
    );
    expect(csp).toContain("'nonce-");
  });

  it.each([false, true])(
    "keeps script-src strictly nonce-only when privy is enabled (dev=%s)",
    (dev) => {
      const csp = buildCsp(NONCE, dev, { privy: true });
      const script = directive(csp, "script-src");
      expect(script).toContain(`'nonce-${NONCE}'`);
      expect(script).toContain("'strict-dynamic'");
      expect(script).not.toContain("'unsafe-inline'");
      expect(script.some((source) => source.startsWith("http") || source === "*")).toBe(false);
    },
  );

  it("admits exact Privy Solana-only origins only when privy is enabled", () => {
    const withoutPrivy = buildCsp(NONCE, false);
    expect(withoutPrivy).not.toContain("auth.privy.io");
    expect(directive(withoutPrivy, "frame-src")).toEqual([...CHART_FRAME_HOSTS]);
    expect(directive(withoutPrivy, "child-src")).toEqual([...CHART_FRAME_HOSTS]);

    const withPrivy = buildCsp(NONCE, false, { privy: true });
    expect(directive(withPrivy, "frame-src")).toContain("https://auth.privy.io");
    expect(directive(withPrivy, "child-src")).toContain("https://auth.privy.io");
    expect(directive(withPrivy, "connect-src")).toContain("https://auth.privy.io");
    expect(directive(withPrivy, "connect-src")).toContain("https://api.mainnet-beta.solana.com");
    expect(directive(withPrivy, "connect-src")).toContain("wss://api.mainnet-beta.solana.com");
    expect(directive(withPrivy, "style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(directive(withPrivy, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(withPrivy, "frame-src")).not.toContain("https://js.stripe.com");

    const withFunding = buildCsp(NONCE, false, { privy: true, funding: true });
    expect(directive(withFunding, "frame-src")).toContain("https://js.stripe.com");
    expect(directive(withFunding, "frame-src")).toContain("https://crypto.link.com");
    expect(directive(withFunding, "connect-src")).toContain("https://api.stripe.com");
    expect(directive(withFunding, "connect-src")).toContain("https://google.com/pay");
    expect(directive(withFunding, "img-src")).toContain("https://*.stripe.com");
    expect(directive(withFunding, "script-src")).not.toContain("'unsafe-inline'");

    // Funding origins are never admitted without Privy.
    const fundingWithoutPrivy = buildCsp(NONCE, false, { privy: false, funding: true });
    expect(fundingWithoutPrivy).not.toContain("stripe.com");
  });
});

describe("forwarding headers", () => {
  const spoofed = {
    "x-forwarded-for": "6.6.6.6",
    forwarded: "for=6.6.6.6",
    "x-real-ip": "6.6.6.6",
    accept: "text/html",
  };

  it("are stripped from a copy", () => {
    const original = new Headers(spoofed);
    const clean = stripForwarding(original);
    expect([...clean.keys()]).toEqual(["accept"]);
    expect(original.get("x-forwarded-for")).toBe("6.6.6.6");
  });

  it.each(["/api/v1/quote", "/report"])("never reach the next hop from %s", (path) => {
    const response = proxy(new NextRequest(`http://localhost:3000${path}`, { headers: spoofed }));
    const forwarded = [...response.headers.entries()].filter(([name]) =>
      name.startsWith("x-middleware-request-"),
    );
    expect(forwarded.length).toBeGreaterThan(0);
    for (const [name, value] of forwarded) {
      expect(name).not.toMatch(/x-forwarded-for|forwarded|x-real-ip/);
      expect(value).not.toContain("6.6.6.6");
    }
  });

  it("sends a CSP on pages and leaves /api to the API's own", () => {
    const page = proxy(new NextRequest("http://localhost:3000/"));
    expect(page.headers.get("content-security-policy")).toContain("'nonce-");
    const api = proxy(new NextRequest("http://localhost:3000/api/v1/meta"));
    expect(api.headers.get("content-security-policy")).toBeNull();
  });
});
