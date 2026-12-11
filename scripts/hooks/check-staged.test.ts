import { describe, expect, it } from "vitest";
import { envFile, problems, secretValues } from "./check-staged";

// Seeds are assembled at run time so this file holds no secret-shaped text itself.
const HELIUS = ["api-key=", "0123abcd-4567-89ef-0123-456789abcdef"].join("");
const CG = ["CG-", "a1".repeat(12)].join("");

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
});
