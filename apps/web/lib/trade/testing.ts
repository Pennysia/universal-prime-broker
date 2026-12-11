/**
 * Trade fixtures for tests, decoded from the contract's constructed examples (only tests may
 * import those, so they are passed in), plus small builders for variations.
 */
import { decode } from "@upb/core/contract/codec";
import { type MetaView, MetaViewSchema } from "@upb/core/contract/meta";
import { BuildTicketSchema, OrderViewSchema } from "@upb/core/contract/order";
import type { WireSchema } from "@upb/core/contract/primitives";
import { QuoteBookSchema } from "@upb/core/contract/quote";
import { TokenListSchema } from "@upb/core/contract/tokens";
import { encodeBase64 } from "@upb/core/contract/transaction";
import type { TokenInfo } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { QuoteBook } from "@upb/core/model/offer";
import type { BuildTicket, OrderView } from "@upb/core/model/order";
import { type ChosenOffer, LIGHTHOUSE_PROGRAM } from "./ticket-check";

function decodeAs<T>(schema: WireSchema<T>, example: unknown): T {
  const decoded = decode(schema, JSON.stringify(example));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

export const decodeBook = (example: unknown): QuoteBook => decodeAs(QuoteBookSchema, example);
export const decodeTicket = (example: unknown): BuildTicket => decodeAs(BuildTicketSchema, example);
export const decodeOrder = (example: unknown): OrderView => decodeAs(OrderViewSchema, example);
export const decodeMeta = (example: unknown): MetaView => decodeAs(MetaViewSchema, example);
export const decodeTokens = (example: unknown): TokenInfo[] =>
  decodeAs(TokenListSchema, example).tokens;

function i128le(value: bigint): number[] {
  const bytes = new Uint8Array(16);
  const view = new DataView(bytes.buffer);
  const v = BigInt.asUintN(128, value);
  view.setBigUint64(0, BigInt.asUintN(64, v), true);
  view.setBigUint64(8, v >> 64n, true);
  return [...bytes];
}

/** A Lighthouse AssertAccountDelta (≥ `bound`) as the server encodes it. */
export function assertData(bound: bigint): number[] {
  return [4, 0, 1, 0, 64, 6, ...i128le(bound), 4];
}

export interface MessageParts {
  /** Required signatures in the header; 1 by default. */
  signers?: number;
  /** The first key (the fee payer). */
  feePayer: string;
  /** Lighthouse instruction data, each sent to the Lighthouse program; the two guards by default. */
  lighthouse: number[][];
}

/**
 * An unsigned wire transaction [1, empty slot, v0 message] with the fee payer, the Lighthouse
 * program, one more key, a blockhash and one Lighthouse instruction per `lighthouse` entry.
 */
export function unsignedWire(parts: MessageParts): Uint8Array {
  const key = (text: string) => {
    const bytes = base58Decode(text);
    if (bytes === null || bytes.length !== 32) throw new Error(`not a key: ${text}`);
    return [...bytes];
  };
  const other = new Array<number>(32).fill(0x2a);
  const ixs = parts.lighthouse.flatMap((data) => [1, 2, 2, 2, data.length, ...data]);
  const message = [
    0x80,
    parts.signers ?? 1,
    0,
    1,
    3,
    ...key(parts.feePayer),
    ...key(LIGHTHOUSE_PROGRAM),
    ...other,
    ...new Array<number>(32).fill(0x11),
    parts.lighthouse.length,
    ...ixs,
    0,
  ];
  return Uint8Array.from([1, ...new Array<number>(64).fill(0), ...message]);
}

/** The ticket rebuilt around a real-shaped message for `taker` with its two guards. */
export function signableTicket(ticket: BuildTicket, taker: string): BuildTicket {
  const wire = unsignedWire({
    feePayer: taker,
    lighthouse: [assertData(ticket.terms.minOut.raw), assertData(-ticket.terms.sell.raw)],
  });
  return { ...ticket, transaction: encodeBase64(wire) };
}

/** The offer a user clicked for `ticket`, as the page holds it. */
export function chosenOfferOf(ticket: BuildTicket): ChosenOffer {
  return {
    id: ticket.offerId,
    provider: ticket.provider,
    sell: ticket.terms.sell,
    out: { mint: ticket.terms.expectedOut.mint, raw: ticket.terms.expectedOut.raw },
    floor: { raw: ticket.terms.minOut.raw, enforcedBy: "lighthouse" },
  };
}
