import { address } from "@solana/kit";
import { lamports } from "@upb/core/model/amount";
import { describe, expect, it } from "vitest";
import { addr, mintOf } from "../balance/test-helpers";
import { SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { AccountInfo, Rpc } from "../types";
import { readExtensions, screenMint, screenMints } from "./mints";

/** A mint's base 82 bytes: no mint authority, supply, decimals, initialized, freeze authority. */
function base(decimals: number, freeze: boolean): number[] {
  const out = new Array(82).fill(0);
  out[44] = decimals;
  out[45] = 1;
  if (freeze) {
    out[46] = 1;
    for (let i = 50; i < 82; i++) out[i] = 9;
  }
  return out;
}

/** A Token-2022 mint with the given extensions (id, value length). */
function token2022(decimals: number, extensions: [number, number][]): number[] {
  const out = [...base(decimals, false), ...new Array(165 - 82).fill(0), 1];
  for (const [id, length] of extensions) {
    out.push(id & 0xff, id >> 8, length & 0xff, length >> 8, ...new Array(length).fill(3));
  }
  return out;
}

function account(owner: AccountInfo["owner"], data: number[]): AccountInfo {
  return {
    address: addr(50),
    lamports: lamports(1_461_600n),
    owner,
    data: Uint8Array.from(data),
    executable: false,
    space: BigInt(data.length),
  };
}

const M = mintOf(60);

describe("screenMint", () => {
  it("reads a plain SPL mint with its freeze authority", () => {
    const result = screenMint(M, account(TOKEN_PROGRAM, base(6, true)));
    expect(result).toEqual({
      ok: true,
      info: {
        mint: M,
        decimals: 6,
        program: "spl-token",
        extensions: [],
        freezeAuthority: addr(9),
      },
    });
  });

  it("accepts a Token-2022 mint whose extensions do not change amounts", () => {
    // MetadataPointer (18, 64 bytes), TokenMetadata (19), ImmutableOwner id (7, no value).
    const data = token2022(9, [
      [18, 64],
      [19, 120],
      [7, 0],
    ]);
    const result = screenMint(M, account(TOKEN_2022_PROGRAM, data));
    expect(result).toMatchObject({
      ok: true,
      info: { program: "token-2022", decimals: 9, extensions: [18, 19, 7] },
    });
  });

  it("refuses a transfer fee and a scaled UI amount, and any unreviewed extension", () => {
    const fee = screenMint(
      M,
      account(
        TOKEN_2022_PROGRAM,
        token2022(6, [
          [18, 64],
          [1, 108],
        ]),
      ),
    );
    expect(fee).toEqual({
      ok: false,
      reason: "unsupported_token",
      refused: { name: "TransferFeeConfig", why: "a transfer fee changes the amount received" },
    });
    const scaled = screenMint(M, account(TOKEN_2022_PROGRAM, token2022(6, [[25, 56]])));
    expect(scaled).toMatchObject({ ok: false, refused: { name: "ScaledUiAmount" } });
    const novel = screenMint(M, account(TOKEN_2022_PROGRAM, token2022(6, [[77, 4]])));
    expect(novel).toMatchObject({ ok: false, refused: { why: "extension not reviewed" } });
  });

  it("fails closed on a truncated TLV, a wrong account type and non-mints", () => {
    const truncated = token2022(6, [[18, 64]]).slice(0, 200);
    expect(readExtensions(Uint8Array.from(truncated))).toBeNull();
    const wrongType = token2022(6, []);
    wrongType[165] = 2;
    expect(screenMint(M, account(TOKEN_2022_PROGRAM, wrongType))).toMatchObject({
      reason: "unsupported_token",
    });
    expect(screenMint(M, account(SYSTEM_PROGRAM, base(6, false)))).toMatchObject({
      reason: "not_a_mint",
    });
    expect(screenMint(M, account(TOKEN_PROGRAM, base(6, false).slice(0, 60)))).toMatchObject({
      reason: "not_a_mint",
    });
    expect(screenMint(M, null)).toMatchObject({ reason: "not_found" });
  });
});

describe("screenMints", () => {
  it("reads every distinct mint with one call", async () => {
    const calls: string[][] = [];
    const rpc: Pick<Rpc, "getMultipleAccounts"> = {
      getMultipleAccounts: async (addresses) => {
        calls.push([...addresses]);
        return addresses.map((a) =>
          a === address(M) ? account(TOKEN_PROGRAM, base(6, false)) : null,
        );
      },
    };
    const other = mintOf(61);
    const result = await screenMints(rpc, [M, other, M]);
    expect(calls).toEqual([[M, other]]);
    expect(result.get(M)?.ok).toBe(true);
    expect(result.get(other)).toMatchObject({ ok: false, reason: "not_found" });
  });
});
