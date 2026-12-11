/** Test fixtures for account service tests (no testkit imports so layering holds). */
import { lamports, type Mint, raw, unixMs, type Wallet } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { OrderView } from "@upb/core/model/order";
import { SPL_ACCOUNT_RENT, SYSTEM_PROGRAM, TOKEN_PROGRAM, WSOL_MINT } from "@upb/solana/constants";
import type { AccountInfo, Address } from "@upb/solana/types";

export function sysAccount(addr: Address, amount: bigint): AccountInfo {
  return {
    address: addr,
    lamports: lamports(amount),
    owner: SYSTEM_PROGRAM,
    data: new Uint8Array(),
    executable: false,
    space: 0n,
  };
}

export function tokAccount(addr: Address, m: Mint, owner: Address, amount: bigint): AccountInfo {
  const data = new Uint8Array(165);
  const view = new DataView(data.buffer);
  data.set(base58Decode(m) as Uint8Array, 0);
  data.set(base58Decode(owner) as Uint8Array, 32);
  view.setBigUint64(64, amount, true);
  data[108] = 1;
  return {
    address: addr,
    lamports: lamports(SPL_ACCOUNT_RENT),
    owner: TOKEN_PROGRAM,
    data,
    executable: false,
    space: 165n,
  };
}

export function mintAccount(addr: Address, decimals: number): AccountInfo {
  const data = new Uint8Array(82);
  data[44] = decimals;
  data[45] = 1;
  return {
    address: addr,
    lamports: lamports(1_461_600n),
    owner: TOKEN_PROGRAM,
    data,
    executable: false,
    space: 82n,
  };
}

export function sampleOrder(
  taker: Wallet,
  buyMint: Mint,
  id: string,
  landed: bigint | null,
  sig: string | null = null,
): OrderView {
  return {
    orderId: id,
    state: landed === null ? "failed" : "landed",
    taker,
    provider: "jupiter",
    offerId: "jupiter:1",
    terms: {
      sell: { mint: WSOL_MINT, raw: raw(1_000_000_000n) },
      expectedOut: { mint: buyMint, raw: raw(150_000_000n) },
      minOut: { mint: buyMint, raw: raw(148_500_000n) },
      fees: [],
    },
    checks: [],
    signature: sig,
    failure: landed === null ? "chain_error" : null,
    createdAt: unixMs(1_700_000_000_000),
    submittedAt: unixMs(1_700_000_001_000),
    settledAt: unixMs(1_700_000_005_000),
    expiresAt: unixMs(1_700_000_045_000),
    receipt:
      landed === null
        ? null
        : {
            orderId: id,
            row: {
              signature: sig ?? "sig1",
              slot: 100n,
              blockTime: unixMs(1_700_000_005_000),
              wallet: taker,
              via: "upb",
              sell: {
                mint: WSOL_MINT,
                raw: raw(1_000_000_000n),
                decimals: 9,
                program: "spl-token",
                symbol: "SOL",
              },
              buy: {
                mint: buyMint,
                raw: raw(landed),
                decimals: 6,
                program: "spl-token",
                symbol: "USDC",
              },
              venue: { programs: [], label: "jupiter" },
              stages: {
                quoteMarket: null,
                quoted: raw(150_000_000n),
                builtMin: raw(148_500_000n),
                simulated: raw(150_000_000n),
                landed: raw(landed),
              },
              fees: [],
              landedNet: raw(landed),
              reference: null,
              unpricedReason: "no_pool",
              cost: {
                marketOut: null,
                vsMarketCentiBps: null,
                costUsd: null,
                feesUsd: null,
                lowerBoundCentiBps: null,
                class: null,
              },
              flags: [],
            },
          },
  };
}
