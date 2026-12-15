import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  BULK_DOMAIN_DEVNET,
  BULK_MIN_DEPOSIT_RAW,
  BULK_USDC_MINT,
  BULK_VAULT_PDA,
  BULK_VAULT_PROGRAM_ID,
  BULK_VAULT_TOKEN_ACCOUNT,
  buildBulkMarketOrder,
  buildBulkSignedOrderBody,
  bulkDepositIx,
  bulkWithdrawIntentIx,
} from "./bulk";
import { hasForbiddenTokenApproval } from "./pacifica";

// Official test vector from Bulk-trade/bulk-keychain `tests/fixtures/wallet-mode-vectors.json`
// (name: "market", mode: "Base58", domain: "devnet", nonce: "42", BTC-USD Buy sz=1.00000001 slippage=25).
const VECTOR_ACCOUNT = address("J2xccRtuG43drESLYznHhLhQkLTdfepcKYbiQ9BsJVaf");
const VECTOR_RAW_HEX =
  "ffffffffffffffff62756c6b2d616374696f6e730201000000000000000000000007000000000000004254432d5553440101e1f505000000000000000100f90295000000002a00000000000000fd1724385aa0c75b64fb78cd602fa1d991fdebf76b13c58ed702eac835e9f61803";
const VECTOR_BASE58_MESSAGE_HEX =
  "335536584c65416844645037484d50746b37684e78325632655742705a5951485644575a6b766d465864784344616d7453467a7856556e435350734c6a334736527555394d386d53765547376a394e4461367735543253584567635265716d796f466843693476686a31593452527358674353335975524d314c44594379455363447533794e6f47476a68357178774256695978555941";

describe("Bulk.trade Solana perps signing & vault instructions", () => {
  it("matches Bulk-trade/bulk-keychain official Base58 market-order test vector byte-for-byte", () => {
    const built = buildBulkMarketOrder({
      symbol: "BTC-USD",
      isBuy: true,
      size: "1.00000001",
      reduceOnly: false,
      isolated: false,
      slippageBps: "25",
      nonce: 42n,
      account: VECTOR_ACCOUNT,
      domain: BULK_DOMAIN_DEVNET,
    });
    expect(built).not.toBeNull();
    if (built === null) return;

    expect(Buffer.from(built.rawBytes).toString("hex")).toBe(VECTOR_RAW_HEX);
    expect(Buffer.from(built.base58SigningBytes).toString("hex")).toBe(VECTOR_BASE58_MESSAGE_HEX);

    const body = buildBulkSignedOrderBody(built, VECTOR_ACCOUNT, "sigBase58");
    expect(body).toEqual({
      actions: [
        {
          m: {
            c: "BTC-USD",
            b: true,
            sz: "1.00000001",
            r: false,
            i: false,
            slippage: "25",
          },
        },
      ],
      nonce: "42",
      account: VECTOR_ACCOUNT,
      signer: VECTOR_ACCOUNT,
      signature: "sigBase58",
    });
  });

  it("fails closed on invalid symbol, zero size, or bad nonce", () => {
    expect(
      buildBulkMarketOrder({
        symbol: "",
        isBuy: true,
        size: "1",
        reduceOnly: false,
        nonce: 1n,
        account: VECTOR_ACCOUNT,
      }),
    ).toBeNull();
    expect(
      buildBulkMarketOrder({
        symbol: "SOL-USD",
        isBuy: true,
        size: "0",
        reduceOnly: false,
        nonce: 1n,
        account: VECTOR_ACCOUNT,
      }),
    ).toBeNull();
    expect(
      buildBulkMarketOrder({
        symbol: "SOL-USD",
        isBuy: true,
        size: "1",
        reduceOnly: false,
        nonce: 0n,
        account: VECTOR_ACCOUNT,
      }),
    ).toBeNull();
  });

  it("matches pinned mainnet vault PDAs and builds approval-free deposit & withdraw instructions", async () => {
    const enc = getAddressEncoder();
    const [vault] = await getProgramDerivedAddress({
      programAddress: BULK_VAULT_PROGRAM_ID,
      seeds: [Buffer.from("vault\0\0\0"), enc.encode(BULK_USDC_MINT)],
    });
    const [vaultAta] = await getProgramDerivedAddress({
      programAddress: BULK_VAULT_PROGRAM_ID,
      seeds: [Buffer.from("vault_ata"), enc.encode(BULK_USDC_MINT)],
    });
    expect(vault).toBe(BULK_VAULT_PDA);
    expect(vaultAta).toBe(BULK_VAULT_TOKEN_ACCOUNT);

    const dep = await bulkDepositIx(VECTOR_ACCOUNT, 25_000_000n);
    expect(dep.programAddress).toBe(BULK_VAULT_PROGRAM_ID);
    expect(dep.accounts).toHaveLength(6);
    expect(dep.data[0]).toBe(2);
    expect(
      new DataView(dep.data.buffer, dep.data.byteOffset, dep.data.byteLength).getBigUint64(1, true),
    ).toBe(25_000_000n);
    expect(hasForbiddenTokenApproval([dep])).toBe(false);

    const wd = await bulkWithdrawIntentIx(VECTOR_ACCOUNT, BULK_MIN_DEPOSIT_RAW);
    expect(wd.programAddress).toBe(BULK_VAULT_PROGRAM_ID);
    expect(wd.accounts).toHaveLength(5);
    expect(wd.data[0]).toBe(4);
    expect(
      new DataView(wd.data.buffer, wd.data.byteOffset, wd.data.byteLength).getBigUint64(1, true),
    ).toBe(1_000_000n);
    expect(hasForbiddenTokenApproval([wd])).toBe(false);
  });
});
