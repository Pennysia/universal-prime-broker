import type { Mint, Wallet } from "@upb/core/model/amount";
import {
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import type { Address } from "@upb/solana/types";
import { describe, expect, it } from "vitest";
import { takerAccounts, tokenProgramOf } from "./accounts";

const UNREVIEWED_MINT = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" as Mint;
const TAKER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" as Wallet;

describe("takerAccounts and tokenProgramOf", () => {
  it("fails closed on unreviewed mints without resolved programs, and derives ATAs when provided", async () => {
    const taker = TAKER;
    expect(tokenProgramOf(UNREVIEWED_MINT)).toBeNull();
    expect(await takerAccounts(taker, WSOL_MINT, UNREVIEWED_MINT)).toBeNull();

    // Non-token programs are rejected fail-closed.
    const badPrograms = new Map<Mint, Address>([[UNREVIEWED_MINT, SYSTEM_PROGRAM]]);
    expect(tokenProgramOf(UNREVIEWED_MINT, badPrograms)).toBeNull();
    expect(await takerAccounts(taker, WSOL_MINT, UNREVIEWED_MINT, badPrograms)).toBeNull();

    // Valid SPL Token and Token-2022 programs derive canonical ATAs.
    const splPrograms = new Map<Mint, Address>([[UNREVIEWED_MINT, TOKEN_PROGRAM]]);
    const splAcc = await takerAccounts(taker, WSOL_MINT, UNREVIEWED_MINT, splPrograms);
    expect(splAcc).not.toBeNull();

    const t22Programs = new Map<Mint, Address>([[UNREVIEWED_MINT, TOKEN_2022_PROGRAM]]);
    const t22Acc = await takerAccounts(taker, WSOL_MINT, UNREVIEWED_MINT, t22Programs);
    expect(t22Acc).not.toBeNull();
    expect(t22Acc?.destination).not.toBe(splAcc?.destination);
  });
});
