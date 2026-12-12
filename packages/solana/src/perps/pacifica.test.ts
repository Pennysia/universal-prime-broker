import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { TOKEN_PROGRAM } from "../constants";
import {
  buildPacificaSignedBody,
  derivePacificaEventAuthority,
  hasForbiddenTokenApproval,
  PACIFICA_CENTRAL_STATE,
  PACIFICA_MIN_DEPOSIT_RAW,
  PACIFICA_PROGRAM_ID,
  PACIFICA_VAULT,
  pacificaDepositIx,
  pacificaSigningBytes,
  parsePacificaMessage,
} from "./pacifica";

const OWNER = address("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM");

describe("solana/perps/pacifica", () => {
  it("produces canonical sorted-JSON signing bytes and round-trips strictly", () => {
    const msg = {
      type: "create_market_order",
      timestamp: 1_797_000_000_000,
      expiryWindow: 60_000,
      data: {
        symbol: "SOL",
        amount: "2.5",
        side: "bid",
        reduce_only: false,
        slippage_percent: "1",
      },
    };
    const bytes = pacificaSigningBytes(msg);
    if (bytes === null) throw new Error("expected canonical bytes");
    const text = new TextDecoder().decode(bytes);
    // Keys sorted alphabetically at every level, compact separators.
    expect(text).toBe(
      '{"data":{"amount":"2.5","reduce_only":false,"side":"bid","slippage_percent":"1","symbol":"SOL"},"expiry_window":60000,"timestamp":1797000000000,"type":"create_market_order"}',
    );
    expect(parsePacificaMessage(bytes)).toEqual(msg);

    // Non-canonical key order or whitespace fails closed.
    const nonCanonical = new TextEncoder().encode(
      '{"type":"create_market_order","data":{},"timestamp":1,"expiry_window":60000}',
    );
    expect(parsePacificaMessage(nonCanonical)).toBeNull();

    // Non-ASCII refused.
    expect(pacificaSigningBytes({ ...msg, data: { note: "café" } })).toBeNull();

    // Signed body flattens data alongside signature metadata.
    expect(buildPacificaSignedBody(msg, OWNER, "sig58")).toMatchObject({
      account: OWNER,
      agent_wallet: null,
      signature: "sig58",
      symbol: "SOL",
      side: "bid",
    });
  });

  it("encodes Pacifica on-chain USDC deposit instruction and rejects token approvals", async () => {
    const ea = await derivePacificaEventAuthority();
    expect(ea.length).toBeGreaterThanOrEqual(32);

    await expect(pacificaDepositIx(OWNER, PACIFICA_MIN_DEPOSIT_RAW - 1n)).rejects.toThrow();

    const ix = await pacificaDepositIx(OWNER, 25_000_000n);
    expect(ix.programAddress).toBe(PACIFICA_PROGRAM_ID);
    expect(ix.accounts).toHaveLength(10);
    expect(ix.accounts[0]).toEqual({ address: OWNER, role: "ws" });
    expect(ix.accounts[2]?.address).toBe(PACIFICA_CENTRAL_STATE);
    expect(ix.accounts[3]?.address).toBe(PACIFICA_VAULT);
    expect(ix.data.length).toBe(16);
    const amountLe = new DataView(
      ix.data.buffer,
      ix.data.byteOffset,
      ix.data.byteLength,
    ).getBigUint64(8, true);
    expect(amountLe).toBe(25_000_000n);

    expect(hasForbiddenTokenApproval([ix])).toBe(false);
    expect(
      hasForbiddenTokenApproval([
        {
          programAddress: TOKEN_PROGRAM,
          accounts: [],
          data: Uint8Array.of(4, 1, 0, 0, 0, 0, 0, 0, 0),
        },
      ]),
    ).toBe(true);
    expect(
      hasForbiddenTokenApproval([
        { programAddress: TOKEN_PROGRAM, accounts: [], data: Uint8Array.of(6) },
      ]),
    ).toBe(true);
  });
});
