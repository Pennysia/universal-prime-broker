import { describe, expect, it } from "vitest";
import { SECRET_SHAPE as RULES_SECRET_SHAPE } from "../rules";
import { envFile, problems, SECRET_SHAPE, secretValues } from "./check-staged";

// Seeds are assembled at run time so this file holds no secret-shaped text itself.
const HELIUS = ["api-key=", "0123abcd-4567-89ef-0123-456789abcdef"].join("");
const CG = ["CG-", "a1".repeat(12)].join("");
const ALCHEMY_KEY = ["alch", "Secret", "0123456789abcdef"].join("");
const ALCHEMY_URL = ["https://solana-mainnet.g.alchemy.com/v2/", ALCHEMY_KEY].join("");
const QUIKNODE_KEY = "f0".repeat(16);
const QUIKNODE_URL = ["https://ep.solana-mainnet.quiknode.pro/", QUIKNODE_KEY, "/"].join("");
const HELIUS_PATH_KEY = "b2".repeat(12);
const HELIUS_PATH_URL = ["https://mainnet.helius-rpc.com/v0/", HELIUS_PATH_KEY].join("");
const HELIUS_TOKEN_URL = ["https://mainnet.helius-rpc.com/?token=", "c3".repeat(12)].join("");
const HELIUS_SLASHLESS_TOKEN_URL = ["https://mainnet.helius-rpc.com?token=", "c3".repeat(12)].join(
  "",
);
const HELIUS_MULTI_PARAM_URL = [
  "https://mainnet.helius-rpc.com?swqos_only=true&token=",
  "c3".repeat(12),
].join("");
const STRIPE_SK = ["sk", "live", "d4".repeat(12)].join("_");
const STRIPE_PK = ["pk", "live", "e5".repeat(12)].join("_");
const GH_CLASSIC = ["ghp", "f6".repeat(16)].join("_");
const GH_FINE = ["github", "pat", "11a2b3c4d5e6f7g8h9i0j1"].join("_");

describe("pre-commit secret check", () => {
  it("refuses env files but not the example", () => {
    expect(envFile(".env")).toBe(true);
    expect(envFile("apps/web/.env.local")).toBe(true);
    expect(envFile(".env.example")).toBe(false);
    expect(envFile("src/env.ts")).toBe(false);
  });

  it("takes keys, tokens and URL queries from .env, and nothing else", () => {
    const text = [
      `COINGECKO_API_KEY=${CG}`,
      `SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?${HELIUS}`,
      "SENDER_URL=https://sender.helius-rpc.com/fast",
      "JUPITER_API_KEY=",
      'INTERNAL_TOKEN="a-long-internal-token-value-0123456789"',
      "API_PORT=4020",
      "# COMMENT_KEY=not-a-value",
    ].join("\n");
    expect(secretValues(text)).toEqual([CG, HELIUS, "a-long-internal-token-value-0123456789"]);
  });

  it("refuses a staged change holding a local secret or a key shape, naming only the file", () => {
    const secrets = ["my-local-jupiter-key-123"];
    expect(problems("a.ts", "const k = 'my-local-jupiter-key-123';", secrets)).toEqual([
      "a.ts: contains a value from your .env",
    ]);
    expect(problems("b.md", `url ...?${HELIUS}`, [])).toEqual([
      "b.md: contains something shaped like a key",
    ]);
    expect(problems("c.ts", "const ok = 1;", secrets)).toEqual([]);
    expect(problems(".env", "X=1", [])[0]).toContain("env files are never committed");
  });

  it("extracts RPC path keys from .env URLs while ignoring short public paths", () => {
    const text = [
      `SOLANA_RPC_URL=${ALCHEMY_URL}`,
      `FALLBACK_RPC_URL=${QUIKNODE_URL}`,
      `HELIUS_PATH_URL=${HELIUS_PATH_URL}`,
      "SENDER_URL=https://sender.helius-rpc.com/fast?swqos_only=true",
    ].join("\n");
    expect(secretValues(text)).toEqual([
      ALCHEMY_KEY,
      QUIKNODE_KEY,
      HELIUS_PATH_KEY,
      "swqos_only=true",
    ]);
  });

  it("extracts URL userinfo passwords of at least 8 characters from .env URLs", () => {
    const pass = ["secret", "pass", "123"].join("");
    const text = [
      `SOLANA_RPC_URL=https://user:${pass}@rpc.example.com/`,
      "FALLBACK_RPC_URL=https://user:short@rpc.example.com/",
      "PUBLIC_RPC_URL=https://user@rpc.example.com/",
    ].join("\n");
    const extracted = secretValues(text);
    expect(extracted).toEqual([pass]);
    expect(
      problems("leak.ts", `const u = "https://user:${pass}@rpc.example.com/";`, extracted),
    ).toEqual(["leak.ts: contains a value from your .env"]);
  });

  it("catches RPC path/query keys and provider key prefixes without false positives", () => {
    const bad = [
      `const x = "${ALCHEMY_URL}";`,
      `const x = "${QUIKNODE_URL}";`,
      `const x = "${HELIUS_PATH_URL}";`,
      `[rpc](${HELIUS_PATH_URL})`,
      `url=${HELIUS_PATH_URL},`,
      `url=${HELIUS_PATH_URL};`,
      `{${HELIUS_PATH_URL}}`,
      `const x = "${HELIUS_TOKEN_URL}";`,
      `const x = "${HELIUS_SLASHLESS_TOKEN_URL}";`,
      `const x = "${HELIUS_MULTI_PARAM_URL}";`,
      `const x = "${STRIPE_SK}";`,
      `const x = "${STRIPE_PK}";`,
      `const x = "${GH_CLASSIC}";`,
      `const x = "${GH_FINE}";`,
    ];
    for (const seed of bad) {
      expect(problems("leak.ts", seed, [])).toEqual([
        "leak.ts: contains something shaped like a key",
      ]);
    }

    const safe = [
      "https://solana-mainnet.g.alchemy.com/v2/<your-key>",
      "https://ep.solana-mainnet.quiknode.pro/<your-key>/",
      "https://sender.helius-rpc.com/fast?swqos_only=true",
      "https://mainnet.helius-rpc.com/?api-key=<your Helius API key>",
      "https://mainnet.helius-rpc.com?token=<your-key>",
      "[rpc](https://mainnet.helius-rpc.com/v0/some-long-document.html)",
      "sk_live_ prefix docs",
      "pk_live_ prefix docs",
      "ghp_ prefix docs",
      "github_pat_ prefix docs",
    ];
    for (const ok of safe) {
      expect(problems("docs.md", ok, [])).toEqual([]);
    }
  });

  it("keeps check-staged SECRET_SHAPE in sync with scripts/rules.ts", () => {
    expect(SECRET_SHAPE.source).toBe(RULES_SECRET_SHAPE.source);
  });
});
