/**
 * Pacifica perpetuals protocol module:
 * - Canonical sorted-JSON signing bytes (`create_market_order`, `update_leverage`, `withdraw`)
 *   and strict round-trip parser `parsePacificaMessage`
 * - On-chain USDC `deposit` instruction encoder (`PCFA5iYg…`)
 * - Strict zero-approval instruction guard (refuses SPL Approve / ApproveChecked / SetAuthority)
 */
import { createHash } from "node:crypto";
import {
  type Address,
  address,
  getProgramDerivedAddress,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from "@solana/kit";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from "../constants";
import { deriveAta } from "../tx/ata";
import { u64le } from "../tx/builders";
import type { Ix } from "../types";

export const PACIFICA_PROGRAM_ID = address("PCFA5iYgmqK6MqPhWNKg7Yv7auX7VZ4Cx7T1eJyrAMH");
export const PACIFICA_CENTRAL_STATE = address("9Gdmhq4Gv1LnNMp7aiS1HSVd7pNnXNMsbuXALCQRmGjY");
export const PACIFICA_VAULT = address("72R843XwZxqWhsJceARQQTTbYtWy6Zw9et2YV4FpRHTa");
export const PACIFICA_USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** Deposits below 10 USDC are not credited by Pacifica. */
export const PACIFICA_MIN_DEPOSIT_RAW = 10_000_000n;

const DEPOSIT_DISC = Uint8Array.from(
  createHash("sha256").update("global:deposit").digest().subarray(0, 8),
);
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;
const FORBIDDEN_TOKEN_OPCODES = new Set([4, 6, 13]); // Approve, SetAuthority, ApproveChecked

export type PacificaValue =
  | string
  | number
  | boolean
  | null
  | { readonly [key: string]: PacificaValue };

export interface PacificaSignedMessage {
  readonly type: string;
  readonly data: { readonly [key: string]: PacificaValue };
  readonly timestamp: number;
  readonly expiryWindow: number;
}

function canonicalize(value: PacificaValue): PacificaValue {
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, PacificaValue> = {};
  for (const key of Object.keys(value).sort()) {
    out[key] = canonicalize(value[key] as PacificaValue);
  }
  return out;
}

/**
 * Produces the exact UTF-8 bytes the wallet signs for Pacifica off-chain operations:
 * `{"data":{…},"expiry_window":…,"timestamp":…,"type":"…"}` with recursively sorted keys
 * and compact separators. Returns null if the message contains non-ASCII characters.
 */
export function pacificaSigningBytes(message: PacificaSignedMessage): Uint8Array | null {
  if (
    message.type.trim().length === 0 ||
    !Number.isSafeInteger(message.timestamp) ||
    message.timestamp <= 0 ||
    !Number.isSafeInteger(message.expiryWindow) ||
    message.expiryWindow <= 0
  ) {
    return null;
  }
  const text = JSON.stringify(
    canonicalize({
      timestamp: message.timestamp,
      expiry_window: message.expiryWindow,
      type: message.type,
      data: message.data,
    }),
  );
  if (!ASCII_PRINTABLE.test(text)) return null;
  return new TextEncoder().encode(text);
}

/** Parses Pacifica signing bytes back into their structured fields ONLY if strictly canonical. */
export function parsePacificaMessage(bytes: Uint8Array): PacificaSignedMessage | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) return null;
  const rec = decoded as Record<string, unknown>;
  if (Object.keys(rec).sort().join(",") !== "data,expiry_window,timestamp,type") return null;

  const { type, data, timestamp, expiry_window: expiryWindow } = rec;
  if (
    typeof type !== "string" ||
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) ||
    typeof expiryWindow !== "number" ||
    !Number.isSafeInteger(expiryWindow)
  ) {
    return null;
  }
  const candidate: PacificaSignedMessage = {
    type,
    data: data as { readonly [key: string]: PacificaValue },
    timestamp,
    expiryWindow,
  };
  const expected = pacificaSigningBytes(candidate);
  if (expected === null || expected.length !== bytes.length) return null;
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i] !== bytes[i]) return null;
  }
  return candidate;
}

/** Formats the flattened JSON POST body Pacifica REST endpoints expect alongside the signature. */
export function buildPacificaSignedBody(
  message: PacificaSignedMessage,
  account: string,
  signatureBase58: string,
): Record<string, unknown> {
  return {
    account,
    agent_wallet: null,
    signature: signatureBase58,
    timestamp: message.timestamp,
    expiry_window: message.expiryWindow,
    ...message.data,
  };
}

/** Derives Pacifica's Anchor `__event_authority` PDA. */
export async function derivePacificaEventAuthority(): Promise<Address> {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PACIFICA_PROGRAM_ID,
    seeds: [new TextEncoder().encode("__event_authority")],
  });
  return pda;
}

/** Encodes Pacifica's on-chain USDC `deposit` instruction (wallet is sole signer, zero approval). */
export async function pacificaDepositIx(owner: Address, amountRaw: bigint): Promise<Ix> {
  if (amountRaw < PACIFICA_MIN_DEPOSIT_RAW) {
    throw new RangeError("pacifica deposit must be at least 10 USDC");
  }
  const [ownerUsdcAta, eventAuthority] = await Promise.all([
    deriveAta(owner, PACIFICA_USDC_MINT, TOKEN_PROGRAM),
    derivePacificaEventAuthority(),
  ]);
  const data = new Uint8Array(16);
  data.set(DEPOSIT_DISC, 0);
  data.set(u64le(amountRaw), 8);

  return {
    programAddress: PACIFICA_PROGRAM_ID,
    accounts: [
      { address: owner, role: "ws" },
      { address: ownerUsdcAta, role: "w" },
      { address: PACIFICA_CENTRAL_STATE, role: "w" },
      { address: PACIFICA_VAULT, role: "w" },
      { address: TOKEN_PROGRAM, role: "r" },
      { address: ATA_PROGRAM, role: "r" },
      { address: PACIFICA_USDC_MINT, role: "r" },
      { address: SYSTEM_PROGRAM, role: "r" },
      { address: eventAuthority, role: "r" },
      { address: PACIFICA_PROGRAM_ID, role: "r" },
    ],
    data,
  };
}

/**
 * Refuses any instruction list containing an SPL Token / Token-2022 Approve, ApproveChecked,
 * or SetAuthority instruction, enforcing the zero-standing-approval invariant.
 */
export function hasForbiddenTokenApproval(instructions: readonly Ix[]): boolean {
  for (const ix of instructions) {
    if (ix.programAddress !== TOKEN_PROGRAM && ix.programAddress !== TOKEN_2022_PROGRAM) continue;
    const opcode = ix.data[0];
    if (opcode !== undefined && FORBIDDEN_TOKEN_OPCODES.has(opcode)) return true;
  }
  return false;
}

/** Verifies a 64-byte Ed25519 signature over `message` against `wallet`'s Solana public key. */
export async function verifyEd25519Message(
  message: Uint8Array,
  signature: Uint8Array,
  wallet: Address,
): Promise<boolean> {
  if (signature.length !== 64) return false;
  try {
    const key = await getPublicKeyFromAddress(wallet);
    return await verifySignature(key, signatureBytes(signature), message);
  } catch {
    return false;
  }
}
