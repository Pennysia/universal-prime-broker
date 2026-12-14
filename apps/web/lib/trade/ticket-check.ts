/**
 * The browser's own check of a build ticket before the wallet is asked to sign (defence in
 * depth; the server already guarantees all of it). The ticket must be for the offer the user
 * clicked: same offer, provider, amount sold, output mint and minimum. Its message must be a v0
 * message with one signer, the taker, paying the fee, and exactly the two Lighthouse guards the
 * server writes: the output rises by at least the offer's minimum, the input falls by at most
 * the amount sold. Anything else, or bytes that do not read exactly, is a mismatch.
 */
import { MAX_PROTOCOL_FEE_BPS } from "@upb/core/fees";
import { base58Decode } from "@upb/core/model/base58";
import type { Offer } from "@upb/core/model/offer";
import type { BuildTicket } from "@upb/core/model/order";

/** What the page knows of the offer the user clicked. */
export type ChosenOffer = Pick<Offer, "id" | "provider" | "sell" | "out" | "floor">;

export type TicketMismatch =
  | "offer"
  | "provider"
  | "sell"
  | "minimum"
  | "expected"
  | "message"
  | "signer"
  | "guards";

/** The immutable Lighthouse v2.0.0 program; the server's guard encoder names the same id. */
export const LIGHTHOUSE_PROGRAM = "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95";

const SIGNATURE_BYTES = 64;
const KEY_BYTES = 32;
const V0 = 0x80;
/** AssertAccountDelta on a token amount, exactly as the server encodes it. */
const ASSERT_HEAD = [4, 0, 1, 0, 64, 6] as const;
const ASSERT_LENGTH = ASSERT_HEAD.length + 16 + 1;
const OP_GTE = 4;

interface Reader {
  bytes: Uint8Array;
  at: number;
}

function byte(r: Reader): number | null {
  const b = r.bytes[r.at];
  if (b === undefined) return null;
  r.at += 1;
  return b;
}

/** A shortvec (compact-u16); null past the end or when longer than three bytes. */
function shortvec(r: Reader): number | null {
  let value = 0;
  for (let i = 0; i < 3; i += 1) {
    const b = byte(r);
    if (b === null) return null;
    value |= (b & 0x7f) << (7 * i);
    if ((b & 0x80) === 0) return value;
  }
  return null;
}

function take(r: Reader, n: number): Uint8Array | null {
  if (r.at + n > r.bytes.length) return null;
  const out = r.bytes.subarray(r.at, r.at + n);
  r.at += n;
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function readI128(data: Uint8Array, at: number): bigint {
  let v = 0n;
  for (let i = 15; i >= 0; i -= 1) v = (v << 8n) | BigInt(data[at + i] ?? 0);
  return BigInt.asIntN(128, v);
}

/** The bound of an AssertAccountDelta (≥) as the server writes it; null for any other bytes. */
function assertBound(data: Uint8Array): bigint | null {
  if (data.length !== ASSERT_LENGTH) return null;
  if (!ASSERT_HEAD.every((b, i) => data[i] === b)) return null;
  if (data[ASSERT_LENGTH - 1] !== OP_GTE) return null;
  return readI128(data, ASSERT_HEAD.length);
}

export interface MessageFacts {
  signers: number;
  feePayer: Uint8Array;
  /** Every Lighthouse AssertAccountDelta bound, in message order. */
  guards: bigint[];
}

/**
 * The facts the page checks in an unsigned wire transaction ([1, empty slot, v0 message]); null
 * when the bytes do not read exactly as one, or a Lighthouse assert is not the server's.
 */
export function readMessage(wire: Uint8Array): MessageFacts | null {
  const r: Reader = { bytes: wire, at: 0 };
  if (shortvec(r) !== 1 || take(r, SIGNATURE_BYTES) === null) return null;
  if (byte(r) !== V0) return null;
  const signers = byte(r);
  if (signers === null || byte(r) === null || byte(r) === null) return null;
  const keyCount = shortvec(r);
  if (keyCount === null || keyCount === 0) return null;
  const keys: Uint8Array[] = [];
  for (let i = 0; i < keyCount; i += 1) {
    const key = take(r, KEY_BYTES);
    if (key === null) return null;
    keys.push(key);
  }
  if (take(r, KEY_BYTES) === null) return null; // recent blockhash
  const lighthouse = base58Decode(LIGHTHOUSE_PROGRAM);
  if (lighthouse === null) return null;
  const guards: bigint[] = [];
  const ixCount = shortvec(r);
  if (ixCount === null) return null;
  for (let i = 0; i < ixCount; i += 1) {
    const program = byte(r);
    const accounts = shortvec(r);
    if (program === null || accounts === null || take(r, accounts) === null) return null;
    const length = shortvec(r);
    const data = length === null ? null : take(r, length);
    if (data === null) return null;
    // A v0 message invokes only static keys; an index past them is malformed.
    const key = keys[program];
    if (key === undefined) return null;
    if (sameBytes(key, lighthouse) && data[0] === ASSERT_HEAD[0]) {
      const bound = assertBound(data);
      if (bound === null) return null;
      guards.push(bound);
    }
  }
  const tables = shortvec(r);
  if (tables === null) return null;
  for (let i = 0; i < tables; i += 1) {
    if (take(r, KEY_BYTES) === null) return null;
    for (let j = 0; j < 2; j += 1) {
      const n = shortvec(r);
      if (n === null || take(r, n) === null) return null;
    }
  }
  if (r.at !== wire.length) return null;
  const feePayer = keys[0];
  return feePayer === undefined ? null : { signers, feePayer, guards };
}

/** Why `ticket` is not the clicked offer's order for `taker`, or null when it is. */
export function ticketMismatch(
  ticket: BuildTicket,
  offer: ChosenOffer,
  taker: string,
  unsigned: Uint8Array,
): TicketMismatch | null {
  const { terms } = ticket;
  if (ticket.offerId !== offer.id) return "offer";
  if (ticket.provider !== offer.provider) return "provider";
  if (terms.sell.mint !== offer.sell.mint || terms.sell.raw !== offer.sell.raw) return "sell";
  if (terms.minOut.mint !== offer.out.mint || terms.minOut.raw !== offer.floor.raw) {
    return "minimum";
  }
  if (terms.expectedOut.mint !== offer.out.mint) return "expected";
  const facts = readMessage(unsigned);
  if (facts === null) return "message";
  const wallet = base58Decode(taker);
  if (facts.signers !== 1 || wallet === null || !sameBytes(facts.feePayer, wallet)) {
    return "signer";
  }
  if (ticket.settlement?.kind === "escrow") {
    // Async on-chain escrow: exactly one Lighthouse input guard (−amount sold); minimum output is
    // enforced on chain by the escrow program when a resolver fills the order.
    if (facts.guards.length !== 1 || facts.guards[0] !== -offer.sell.raw) return "guards";
    return null;
  }
  // Exactly two guards, in any order: output +minimum, input −(amount sold) or tighter by <= 1%
  // when a bounded input-side protocol fee is transferred before the swap.
  const [low, high, ...rest] = [...facts.guards].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const maxFee = (offer.sell.raw * BigInt(MAX_PROTOCOL_FEE_BPS)) / 10_000n;
  const inputOk = low !== undefined && low >= -offer.sell.raw && low <= -(offer.sell.raw - maxFee);
  if (rest.length > 0 || !inputOk || high !== offer.floor.raw) return "guards";
  return null;
}
