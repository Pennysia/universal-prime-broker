import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "../constants";
import { deriveAta, isTokenProgram, tokenProgramOf } from "./ata";

/**
 * Accounts read from the two captured mainnet transactions in ../rpc/fixtures (2026-12-11):
 * the wSOL rows come from the ATA program's own createIdempotent (which checks the derivation
 * on chain); the Token-2022 rows are the wallets' pump-token accounts in the same transactions.
 */
const KNOWN = [
  {
    case: "SPL wSOL, router sell",
    owner: "4xbeoxDPTUeiaAvt5afxNtLHPYqUW7Xb3X4sK8sMvCqQ",
    mint: WSOL_MINT,
    program: TOKEN_PROGRAM,
    ata: "BpWnRNSFW6VDPDm6unBJJGqMY3WYUKJfVfi9vDpkicFs",
  },
  {
    case: "SPL wSOL, Jupiter buy",
    owner: "BhRbcGqcQVHadpBz1iZP6i8M1kQQ6nvZqzDGerFq3Lit",
    mint: WSOL_MINT,
    program: TOKEN_PROGRAM,
    ata: "26HbBvp1nm9bsi8q9Zk24Q4AatKYrPZsaqkX9kHUReGR",
  },
  {
    case: "SPL USDC, router sell",
    owner: "9nnLbotNTcUhvbrsA6Mdkx45Sm82G35zo28AqUvjExn8",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    program: TOKEN_PROGRAM,
    ata: "EXrqY7jLTLp83H38L8Zw3GvGkk1KoQbYTckPGBghwD8X",
  },
  {
    case: "Token-2022 pump token, router sell",
    owner: "4xbeoxDPTUeiaAvt5afxNtLHPYqUW7Xb3X4sK8sMvCqQ",
    mint: "4r4ohWwRwi4hnb69BbKuE3yH7P63RtVCywA6CrARpump",
    program: TOKEN_2022_PROGRAM,
    ata: "He8qKNLhP1ufZn1nJVs9TUKQXfuTS7Xhzrf1YH8BpAjB",
  },
  {
    case: "Token-2022 pump token, Jupiter buy",
    owner: "BhRbcGqcQVHadpBz1iZP6i8M1kQQ6nvZqzDGerFq3Lit",
    mint: "D7MyAD7k3AqJpg4uxjUcmL51EDHrEsJxkjUynsxcpump",
    program: TOKEN_2022_PROGRAM,
    ata: "D91Ma8jqwyhY75huxL4JXeVFo1yKwjTdffiKnSg8Zvmh",
  },
];

const OWNER = address("4xbeoxDPTUeiaAvt5afxNtLHPYqUW7Xb3X4sK8sMvCqQ");

describe("deriveAta", () => {
  it.each(KNOWN)("$case", async (row) => {
    const ata = await deriveAta(address(row.owner), address(row.mint), row.program);
    expect(ata).toBe(row.ata);
  });

  it("depends on the token program", async () => {
    const spl = await deriveAta(OWNER, WSOL_MINT, TOKEN_PROGRAM);
    const t22 = await deriveAta(OWNER, WSOL_MINT, TOKEN_2022_PROGRAM);
    expect(spl).not.toBe(t22);
  });

  it("refuses any other program", async () => {
    await expect(deriveAta(OWNER, WSOL_MINT, SYSTEM_PROGRAM)).rejects.toThrow(RangeError);
  });
});

describe("token programs", () => {
  it("recognises only the two token programs", () => {
    expect(isTokenProgram(TOKEN_PROGRAM)).toBe(true);
    expect(isTokenProgram(TOKEN_2022_PROGRAM)).toBe(true);
    expect(isTokenProgram(SYSTEM_PROGRAM)).toBe(false);
  });

  it("maps the TokenInfo label", () => {
    expect(tokenProgramOf("spl-token")).toBe(TOKEN_PROGRAM);
    expect(tokenProgramOf("token-2022")).toBe(TOKEN_2022_PROGRAM);
  });
});
