/**
 * Decodes the System, SPL Token / Token-2022 and ATA instructions that move SOL or open and
 * close token accounts, from either the RPC's jsonParsed form or raw base58 data, so landed
 * transactions and simulations read the same way. Anything else is `other`.
 */
import {
  type Address,
  getAddressDecoder,
  getBase58Decoder,
  getBase58Encoder,
  isAddress,
} from "@solana/kit";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import type { Ix, ParsedIx } from "../types";

export type KnownIx =
  | { kind: "transfer"; from: Address; to: Address; lamports: bigint }
  | { kind: "create_account"; payer: Address; account: Address; lamports: bigint }
  | { kind: "ata_create"; payer: Address; account: Address; owner: Address; idempotent: boolean }
  | { kind: "token_init"; account: Address; owner: Address }
  | { kind: "token_close"; account: Address; destination: Address; authority: Address }
  | { kind: "other" };

const OTHER: KnownIx = { kind: "other" };

function infoAddress(info: Readonly<Record<string, unknown>>, key: string): Address | null {
  const value = info[key];
  return typeof value === "string" && isAddress(value) ? value : null;
}

function infoLamports(info: Readonly<Record<string, unknown>>): bigint | null {
  const value = info["lamports"];
  if (typeof value === "bigint") return value >= 0n ? value : null;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? BigInt(value)
    : null;
}

function fromParsed(ix: ParsedIx, type: string, info: Readonly<Record<string, unknown>>): KnownIx {
  const a = (key: string) => infoAddress(info, key);
  if (ix.programId === SYSTEM_PROGRAM) {
    const source = a("source");
    const lamports = infoLamports(info);
    if (source === null || lamports === null) return OTHER;
    if (type === "transfer") {
      const to = a("destination");
      return to === null ? OTHER : { kind: "transfer", from: source, to, lamports };
    }
    if (type === "createAccount" || type === "createAccountWithSeed") {
      const account = a("newAccount");
      return account === null
        ? OTHER
        : { kind: "create_account", payer: source, account, lamports };
    }
    return OTHER;
  }
  if (ix.programId === ATA_PROGRAM && (type === "create" || type === "createIdempotent")) {
    const [payer, account, owner] = [a("source"), a("account"), a("wallet")];
    if (payer === null || account === null || owner === null) return OTHER;
    return { kind: "ata_create", payer, account, owner, idempotent: type === "createIdempotent" };
  }
  if (ix.programId === TOKEN_PROGRAM || ix.programId === TOKEN_2022_PROGRAM) {
    if (/^initializeAccount[23]?$/.test(type)) {
      const [account, owner] = [a("account"), a("owner")];
      return account === null || owner === null ? OTHER : { kind: "token_init", account, owner };
    }
    if (type === "closeAccount") {
      const [account, destination] = [a("account"), a("destination")];
      const authority = a("owner") ?? a("multisigOwner");
      if (account === null || destination === null || authority === null) return OTHER;
      return { kind: "token_close", account, destination, authority };
    }
  }
  return OTHER;
}

const base58 = getBase58Encoder();
const addressDecoder = getAddressDecoder();
const base58Decoder = getBase58Decoder();

function u64At(data: Uint8Array, offset: number): bigint | null {
  if (data.length < offset + 8) return null;
  return new DataView(data.buffer, data.byteOffset).getBigUint64(offset, true);
}

function fromRaw(ix: ParsedIx, text: string): KnownIx {
  let data: Uint8Array;
  try {
    data = Uint8Array.from(base58.encode(text));
  } catch {
    return OTHER;
  }
  const acc = (i: number) => ix.accounts[i] ?? null;
  if (ix.programId === SYSTEM_PROGRAM) {
    if (data.length < 4) return OTHER;
    const tag = new DataView(data.buffer).getUint32(0, true);
    const [from, to] = [acc(0), acc(1)];
    if (from === null || to === null) return OTHER;
    const lamports = u64At(data, 4);
    if (tag === 2 && data.length === 12 && lamports !== null) {
      return { kind: "transfer", from, to, lamports };
    }
    if (tag === 0 && data.length === 52 && lamports !== null) {
      return { kind: "create_account", payer: from, account: to, lamports };
    }
    return OTHER;
  }
  if (ix.programId === ATA_PROGRAM) {
    const idempotent = data.length === 1 && data[0] === 1;
    if (!(data.length === 0 || (data.length === 1 && data[0] === 0) || idempotent)) return OTHER;
    const [payer, account, owner] = [acc(0), acc(1), acc(2)];
    if (payer === null || account === null || owner === null) return OTHER;
    return { kind: "ata_create", payer, account, owner, idempotent };
  }
  if (ix.programId === TOKEN_PROGRAM || ix.programId === TOKEN_2022_PROGRAM) {
    const tag = data[0];
    const account = acc(0);
    if (account === null) return OTHER;
    if (tag === 1 && data.length === 1) {
      const owner = acc(2);
      return owner === null ? OTHER : { kind: "token_init", account, owner };
    }
    if ((tag === 16 || tag === 18) && data.length === 33) {
      return { kind: "token_init", account, owner: addressDecoder.decode(data.subarray(1)) };
    }
    if (tag === 9 && data.length === 1) {
      const [destination, authority] = [acc(1), acc(2)];
      if (destination === null || authority === null) return OTHER;
      return { kind: "token_close", account, destination, authority };
    }
  }
  return OTHER;
}

export function decodeKnown(ix: ParsedIx): KnownIx {
  if (ix.parsed !== null) return fromParsed(ix, ix.parsed.type, ix.parsed.info);
  if (ix.data !== null) return fromRaw(ix, ix.data);
  return OTHER;
}

/** Top-level instructions with their inner ones right after, in execution order. */
export function flatten(
  instructions: readonly ParsedIx[],
  inner: readonly { index: number; instructions: ParsedIx[] }[],
): { ix: ParsedIx; top: number; depth: "top" | "inner" }[] {
  const byIndex = new Map(inner.map((g) => [g.index, g.instructions]));
  return instructions.flatMap((ix, top) => [
    { ix, top, depth: "top" as const },
    ...(byIndex.get(top) ?? []).map((child) => ({ ix: child, top, depth: "inner" as const })),
  ]);
}

/** One of our own composed instructions in the RPC's raw form, so it decodes like a landed one. */
export function ixToParsed(ix: Ix, stackHeight: number | null = 1): ParsedIx {
  return {
    programId: ix.programAddress,
    accounts: ix.accounts.map((a) => a.address),
    parsed: null,
    data: base58Decoder.decode(ix.data),
    stackHeight,
  };
}
