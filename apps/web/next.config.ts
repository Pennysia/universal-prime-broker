import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// The repository's one .env (the README's "cp .env.example .env") also serves the web app. It is
// loaded here rather than with node --env-file-if-exists, which Next copies into its workers'
// NODE_OPTIONS, where Node refuses it.
const rootEnv = resolve(process.cwd(), "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// The one environment read in the web app (design 2.3): where /api/* goes. Empty = default.
const DEFAULT_API_ORIGIN = "http://127.0.0.1:4020";
const apiOrigin = new URL(process.env["API_ORIGIN"]?.trim() || DEFAULT_API_ORIGIN).origin;
const production = process.env["NODE_ENV"] === "production";
const privyOn = /^[a-z0-9]{10,64}$/i.test(process.env["NEXT_PUBLIC_PRIVY_APP_ID"]?.trim() ?? "");
const fundingOn =
  privyOn &&
  (process.env["NEXT_PUBLIC_CARD_TOPUP"]?.trim().toLowerCase() !== "off" ||
    process.env["NEXT_PUBLIC_BANK_DEPOSIT"]?.trim().toLowerCase() === "on");

const paymentPolicy = fundingOn
  ? 'payment=(self "https://js.stripe.com" "https://crypto.link.com" "https://link.com")'
  : "payment=()";

const securityHeaders = [
  // Privy OAuth/wallet popups require same-origin-allow-popups; default stays strict same-origin.
  {
    key: "Cross-Origin-Opener-Policy",
    value: privyOn ? "same-origin-allow-popups" : "same-origin",
  },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: privyOn
      ? `accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), ${paymentPolicy}, usb=(), interest-cohort=(), publickey-credentials-get=(self "https://auth.privy.io"), publickey-credentials-create=(self "https://auth.privy.io")`
      : "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=(), interest-cohort=()",
  },
  ...(production
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@upb/core"],
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/internal/admin/:path*", destination: `${apiOrigin}/internal/admin/:path*` },
    ];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
