/**
 * What the order routes read (design 2.6): the build body `{quoteId, offerId, taker}` and the
 * submit body `{signedTransaction}` through the contract's schemas, and order ids. The taker
 * must be on the ed25519 curve, since it signs (a program-derived address never can); quote
 * ids are server ids and offer ids are bounded text. Order ids are 128 random bits,
 * base64url, so they cannot be guessed; there are no accounts.
 */
import { asSchema, parseWire } from "@upb/core/contract/codec";
import {
  type BuildRequest,
  BuildRequestSchema,
  type BundleSubmitRequest,
  BundleSubmitRequestSchema,
  type SubmitRequest,
  SubmitRequestSchema,
} from "@upb/core/contract/order";
import { decodeBase64 } from "@upb/core/contract/transaction";
import { IdSchema } from "@upb/core/contract/values";
import type { Schema } from "../../http/types";
import type { RandomFn } from "../../module";

/** The build body is three short fields. */
export const BUILD_MAX_BYTES = 1_024;
/** One base64 packet (1,644 characters) and the JSON around it. */
export const SUBMIT_MAX_BYTES = 4_096;
/** Up to 5 signed base64 transactions for atomic bundle submit. */
export const BUNDLE_SUBMIT_MAX_BYTES = 24_576;

export const BUILD_BODY: Schema<BuildRequest> = asSchema(BuildRequestSchema);
export const SUBMIT_BODY: Schema<SubmitRequest> = asSchema(SubmitRequestSchema);
export const BUNDLE_SUBMIT_BODY: Schema<BundleSubmitRequest> = asSchema(BundleSubmitRequestSchema);

/** 128 random bits, base64url, with a prefix: `o_` + 22 characters. */
export function newOrderId(random: RandomFn): string {
  const bytes = random(16);
  if (bytes.length !== 16) throw new RangeError("random: expected 16 bytes");
  return `o_${Buffer.from(bytes).toString("base64url")}`;
}

/** The order id of a `:id` path segment, or null when it cannot be one of ours. */
export function orderIdOf(param: string | undefined): string | null {
  const parsed = parseWire(IdSchema, param);
  return parsed.ok ? parsed.value : null;
}

/** The signed bytes of a submit body (the schema has already checked their shape). */
export function signedBytesOf(request: SubmitRequest): Uint8Array {
  const bytes = decodeBase64(request.signedTransaction);
  if (bytes === null) throw new RangeError("submit: the schema let through invalid base64");
  return bytes;
}
