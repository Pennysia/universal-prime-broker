/**
 * Live check of the reviewed token list against chain (keyless, read-only, one RPC call):
 * each mint's decimals and token program match the account, and each pinned reference pool's
 * account holds its mint. Lives in scripts/ because core tests may neither import the
 * testkit nor read the environment.
 */
import { live } from "@upb/testkit/live";
import { describe, expect, it } from "vitest";
import { base58Decode } from "../../packages/core/src/model/base58";
import { REVIEWED_TOKENS } from "../../packages/core/src/tokens/reviewed";
import { parseMintAccount, TOKEN_PROGRAMS } from "./transform";

const RPC = "https://api.mainnet-beta.solana.com";

interface Account {
  owner: string;
  data: [string, "base64"];
}

async function accounts(addresses: string[]): Promise<(Account | null)[]> {
  const out: (Account | null)[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const chunk = addresses.slice(i, i + 100);
    const response = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getMultipleAccounts",
        params: [chunk, { encoding: "base64", commitment: "confirmed" }],
      }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { result?: { value?: (Account | null)[] } };
    const value = body.result?.value;
    if (!Array.isArray(value) || value.length !== chunk.length) {
      throw new Error("unexpected getMultipleAccounts answer");
    }
    out.push(...value);
  }
  return out;
}

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

describe.skipIf(!live())("reviewed tokens vs chain", () => {
  it("decimals, program and reference pools match", async () => {
    const mints = REVIEWED_TOKENS.map((t) => t.mint);
    const pools = REVIEWED_TOKENS.map((t) => t.referencePool ?? "");
    const found = await accounts([...mints, ...pools]);

    REVIEWED_TOKENS.forEach((token, i) => {
      const mintAccount = found[i];
      expect(mintAccount, `${token.symbol} mint`).not.toBeNull();
      const facts = parseMintAccount(mintAccount);
      expect(facts.initialized, token.symbol).toBe(true);
      expect(facts.decimals, `${token.symbol} decimals`).toBe(token.decimals);
      expect(TOKEN_PROGRAMS[facts.owner], `${token.symbol} program`).toBe(token.program);

      const pool = found[mints.length + i];
      expect(pool, `${token.symbol} pool`).not.toBeNull();
      const data = Buffer.from(pool?.data[0] ?? "", "base64");
      const mintBytes = base58Decode(token.mint) ?? new Uint8Array();
      expect(contains(data, mintBytes), `${token.symbol} pool holds its mint`).toBe(true);
    });
  });
});
