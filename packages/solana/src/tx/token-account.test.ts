import { describe, expect, it } from "vitest";
import { addr, mintOf } from "../balance/test-helpers";
import { TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import { systemAccount, tokenAccount, tokenAccountData } from "./testing";
import { decodeTokenAccount } from "./token-account";

const ACCOUNT = addr(30);
const OWNER = addr(31);
const DELEGATE = addr(32);
const MINT = mintOf(33);

describe("decodeTokenAccount", () => {
  it("reads every field of an SPL account", () => {
    const info = tokenAccount(ACCOUNT, {
      mint: MINT,
      owner: OWNER,
      amount: 2n ** 64n - 1n,
      delegate: DELEGATE,
      delegatedAmount: 500n,
      closeAuthority: OWNER,
      native: 2_039_280n,
    });
    expect(decodeTokenAccount(info)).toEqual({
      program: TOKEN_PROGRAM,
      mint: MINT,
      owner: OWNER,
      amount: 2n ** 64n - 1n,
      delegate: DELEGATE,
      delegatedAmount: 500n,
      closeAuthority: OWNER,
      frozen: false,
      nativeReserve: 2_039_280n,
    });
  });

  it("reads a Token-2022 account and a frozen one", () => {
    const info = tokenAccount(ACCOUNT, {
      mint: MINT,
      owner: OWNER,
      amount: 7n,
      t22: true,
      frozen: true,
    });
    expect(decodeTokenAccount(info)).toMatchObject({
      program: TOKEN_2022_PROGRAM,
      amount: 7n,
      delegate: null,
      closeAuthority: null,
      frozen: true,
      nativeReserve: null,
    });
  });

  it.each([
    ["absent", null],
    ["a System account", systemAccount(ACCOUNT, 1n)],
    [
      "a mint (82 bytes)",
      {
        ...tokenAccount(ACCOUNT, { mint: MINT, owner: OWNER, amount: 1n }),
        data: new Uint8Array(82),
      },
    ],
    [
      "an SPL account with extra bytes (even a Token-2022 account type)",
      {
        ...tokenAccount(ACCOUNT, { mint: MINT, owner: OWNER, amount: 1n }),
        data: Uint8Array.from([
          ...tokenAccountData({ mint: MINT, owner: OWNER, amount: 1n }),
          2,
          0,
          0,
          0,
        ]),
      },
    ],
  ])("null for %s", (_name, info) => {
    expect(decodeTokenAccount(info)).toBeNull();
  });

  it("null for an uninitialized account, a Token-2022 mint or a bad option tag", () => {
    const spec = { mint: MINT, owner: OWNER, amount: 1n };
    const uninitialized = tokenAccountData(spec);
    uninitialized[108] = 0;
    const t22Mint = tokenAccountData({ ...spec, t22: true });
    t22Mint[165] = 1;
    const badTag = tokenAccountData(spec);
    badTag[72] = 2;
    const base = tokenAccount(ACCOUNT, spec);
    expect(decodeTokenAccount({ ...base, data: uninitialized })).toBeNull();
    expect(decodeTokenAccount({ ...base, owner: TOKEN_2022_PROGRAM, data: t22Mint })).toBeNull();
    expect(decodeTokenAccount({ ...base, data: badTag })).toBeNull();
  });
});
