/**
 * SOL the wallet sends outside the swap path (design C6). A System transfer from the wallet to
 * a known tip account, at any depth, is a `tip`. A top-level System transfer from the wallet
 * to anything that is not the wallet's own (its address, or a token account it owns: a wSOL
 * wrap) is `third_party`, with its destination: a bot fee, a referral, a gift. Transfers inside
 * a router's or venue's instruction are the swap itself and stay in execution cost.
 */
import type { Address } from "@solana/kit";
import { type Lamports, lamports } from "@upb/core/model/amount";
import { TIP_ACCOUNTS } from "../constants";
import type { BalanceSnapshot, ParsedIx } from "../types";
import { decodeKnown, flatten } from "./known-ix";

export interface SolTransfer {
  kind: "tip" | "third_party";
  to: Address;
  lamports: Lamports;
  /** The tip service (Jito, Helius Sender, Nozomi) for a tip; null otherwise. */
  service: string | null;
}

/** Token accounts the wallet owns at either side, or opens for itself in this transaction. */
export function walletTokenAccounts(
  snapshot: BalanceSnapshot,
  wallet: Address,
  instructions: readonly ParsedIx[],
  inner: readonly { index: number; instructions: ParsedIx[] }[],
): Set<Address> {
  const out = new Set<Address>();
  for (const b of [...snapshot.preTokens, ...snapshot.postTokens]) {
    const key = snapshot.accountKeys[b.accountIndex];
    if (b.owner === wallet && key !== undefined) out.add(key);
  }
  for (const { ix } of flatten(instructions, inner)) {
    const known = decodeKnown(ix);
    if ((known.kind === "ata_create" || known.kind === "token_init") && known.owner === wallet) {
      out.add(known.account);
    }
  }
  return out;
}

export function feeTransfers(
  snapshot: BalanceSnapshot,
  wallet: Address,
  instructions: readonly ParsedIx[],
  inner: readonly { index: number; instructions: ParsedIx[] }[],
): SolTransfer[] {
  const own = walletTokenAccounts(snapshot, wallet, instructions, inner);
  const out: SolTransfer[] = [];
  for (const { ix, depth } of flatten(instructions, inner)) {
    const known = decodeKnown(ix);
    if (known.kind !== "transfer" || known.from !== wallet || known.lamports === 0n) continue;
    const tip = TIP_ACCOUNTS.get(known.to);
    if (tip !== undefined) {
      out.push({
        kind: "tip",
        to: known.to,
        lamports: lamports(known.lamports),
        service: tip.service,
      });
      continue;
    }
    if (depth !== "top" || known.to === wallet || own.has(known.to)) continue;
    out.push({
      kind: "third_party",
      to: known.to,
      lamports: lamports(known.lamports),
      service: null,
    });
  }
  return out;
}

export function totalLamports(transfers: readonly SolTransfer[]): bigint {
  return transfers.reduce((sum, t) => sum + t.lamports, 0n);
}
