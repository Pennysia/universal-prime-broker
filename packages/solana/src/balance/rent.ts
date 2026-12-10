/**
 * Accounts a transaction opens or closes, and the rent they actually lock or release (design
 * C5). Instructions (top level and inner: createAccount, ATA create / createIdempotent,
 * initializeAccount*, closeAccount) name the candidates and who paid or received; the amount
 * always comes from the account's own balances, never from a constant.
 */
import type { Address } from "@solana/kit";
import { type Lamports, lamports } from "@upb/core/model/amount";
import { WSOL_MINT } from "../constants";
import type { BalanceSnapshot, ParsedIx } from "../types";
import { decodeKnown, flatten } from "./known-ix";

export interface RentEvent {
  account: Address;
  /** opened: no lamports before, some after; closed: some before, none after. */
  kind: "opened" | "closed";
  /** Rent locked (opened) or released (closed): lamports minus any native wSOL amount. */
  lamports: Lamports;
  /** Who paid (opened) or who received (closed); null when no instruction names one. */
  counterparty: Address | null;
  /** Token account owner, when an instruction names it. */
  owner: Address | null;
}

interface Candidate {
  counterparty: Address | null;
  owner: Address | null;
}

function nativeAmount(snapshot: BalanceSnapshot, index: number, side: "pre" | "post"): bigint {
  const list = side === "pre" ? snapshot.preTokens : snapshot.postTokens;
  const row = list.find((b) => b.accountIndex === index && b.mint === WSOL_MINT);
  return row?.amount ?? 0n;
}

export function rentEvents(
  snapshot: BalanceSnapshot,
  instructions: readonly ParsedIx[],
  inner: readonly { index: number; instructions: ParsedIx[] }[],
): RentEvent[] {
  const opened = new Map<Address, Candidate>();
  const closed = new Map<Address, Candidate>();
  const open = (account: Address, next: Partial<Candidate>) => {
    const was = opened.get(account) ?? { counterparty: null, owner: null };
    opened.set(account, {
      counterparty: was.counterparty ?? next.counterparty ?? null,
      owner: next.owner ?? was.owner,
    });
  };
  for (const { ix } of flatten(instructions, inner)) {
    const known = decodeKnown(ix);
    if (known.kind === "create_account") open(known.account, { counterparty: known.payer });
    if (known.kind === "ata_create") {
      open(known.account, { counterparty: known.payer, owner: known.owner });
    }
    if (known.kind === "token_init") open(known.account, { owner: known.owner });
    if (known.kind === "token_close") {
      closed.set(known.account, { counterparty: known.destination, owner: known.authority });
    }
  }
  const events: RentEvent[] = [];
  for (const [kind, candidates] of [
    ["opened", opened],
    ["closed", closed],
  ] as const) {
    for (const [account, c] of candidates) {
      const index = snapshot.accountKeys.indexOf(account);
      if (index < 0) continue;
      const pre = snapshot.preLamports[index] ?? 0n;
      const post = snapshot.postLamports[index] ?? 0n;
      const rent =
        kind === "opened"
          ? pre === 0n && post > 0n
            ? post - nativeAmount(snapshot, index, "post")
            : null
          : pre > 0n && post === 0n
            ? pre - nativeAmount(snapshot, index, "pre")
            : null;
      if (rent === null || rent < 0n) continue;
      events.push({
        account,
        kind,
        lamports: lamports(rent),
        counterparty: c.counterparty,
        owner: c.owner,
      });
    }
  }
  return events;
}

/** Rent the payer locked minus rent it got back: what the transaction cost it in rent. */
export function netRentPaidBy(events: readonly RentEvent[], payer: Address): bigint {
  let net = 0n;
  for (const e of events) {
    if (e.counterparty !== payer) continue;
    net += e.kind === "opened" ? e.lamports : -e.lamports;
  }
  return net;
}
