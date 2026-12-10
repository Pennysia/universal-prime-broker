import { type NextRequest, NextResponse } from "next/server";
import { buildCsp, newNonce, stripForwarding } from "./lib/csp";

// NODE_ENV is a build-time constant here, not configuration (ADR 0002, rules test).
const dev = process.env.NODE_ENV === "development";

/**
 * Runs before every page and every /api rewrite: strips client-supplied forwarding headers,
 * and gives each page request a fresh nonce and its CSP (Next applies the nonce to its own
 * scripts from the request's CSP header).
 */
export function proxy(request: NextRequest): NextResponse {
  const headers = stripForwarding(request.headers);
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next({ request: { headers } });
  }
  const nonce = newNonce((bytes) => crypto.getRandomValues(bytes));
  const csp = buildCsp(nonce, dev);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
