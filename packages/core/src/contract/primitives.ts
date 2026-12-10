/**
 * Wire primitives: each schema reads the wire form (amounts as canonical decimal strings,
 * times as integer ms) and outputs the branded model type through the model's constructors.
 * Validation runs first, so a constructor never throws inside a schema.
 */
import * as v from "valibot";
import {
  type CentiBps,
  centiBps,
  decimals,
  isAddress,
  type Lamports,
  lamports,
  MAX_DECIMALS,
  type MicroLamportsPerCu,
  type Mint,
  microLamportsPerCu,
  mint,
  type PriceE18,
  priceE18,
  type Raw,
  raw,
  U64_MAX,
  type UnixMs,
  type UsdE18,
  unixMs,
  usdE18,
  type Wallet,
  wallet,
} from "../model/amount";
import { base58Decode } from "../model/base58";
import { isOnCurve } from "./on-curve";

/** A schema from wire input to the model type `T`. */
export type WireSchema<T> = v.GenericSchema<unknown, T>;

const U64_TEXT = /^(0|[1-9]\d{0,19})$/;
/** Signed, no "-0", no leading zeros, at most 60 digits (bounds the work BigInt does). */
const INT_TEXT = /^(0|-?[1-9]\d{0,59})$/;
const POSITIVE_TEXT = /^[1-9]\d{0,59}$/;

const u64Text = v.pipe(
  v.string(),
  v.regex(U64_TEXT, "not a canonical unsigned integer"),
  v.check((text) => U64_TEXT.test(text) && BigInt(text) <= U64_MAX, "above 2^64-1"),
);

const intText = v.pipe(v.string(), v.regex(INT_TEXT, "not a canonical integer"));
const positiveText = v.pipe(v.string(), v.regex(POSITIVE_TEXT, "not a positive integer"));

/** A raw token amount: canonical decimal string, 0..2^64-1. */
export const RawSchema: WireSchema<Raw> = v.pipe(
  u64Text,
  v.transform((text) => raw(text)),
);

/** A raw amount that must be > 0 (what a user sells). */
export const PositiveRawSchema: WireSchema<Raw> = v.pipe(
  u64Text,
  v.check((text) => text !== "0", "must be > 0"),
  v.transform((text) => raw(text)),
);

export const LamportsSchema: WireSchema<Lamports> = v.pipe(
  u64Text,
  v.transform((text) => lamports(text)),
);

export const MicroLamportsPerCuSchema: WireSchema<MicroLamportsPerCu> = v.pipe(
  u64Text,
  v.transform((text) => microLamportsPerCu(text)),
);

/** An unbranded u64 (slots, block heights). */
export const U64Schema: WireSchema<bigint> = v.pipe(
  u64Text,
  v.transform((text) => BigInt(text)),
);

/** Hundredths of a basis point, signed. */
export const CentiBpsSchema: WireSchema<CentiBps> = v.pipe(
  intText,
  v.transform((text) => centiBps(BigInt(text))),
);

/** US dollars × 10^18, signed. */
export const UsdE18Schema: WireSchema<UsdE18> = v.pipe(
  intText,
  v.transform((text) => usdE18(BigInt(text))),
);

/** Quote units per whole base token × 10^18, > 0. */
export const PriceE18Schema: WireSchema<PriceE18> = v.pipe(
  positiveText,
  v.transform((text) => priceE18(BigInt(text))),
);

const addressText = v.pipe(v.string(), v.check(isAddress, "not a 32-byte base58 address"));

/** Any 32-byte base58 address that is not a mint or a wallet (pools, programs). */
export const AddressSchema: WireSchema<string> = addressText;

export const MintSchema: WireSchema<Mint> = v.pipe(
  addressText,
  v.transform((text) => mint(text)),
);

/** Any address, on or off the curve (a report may read a program-owned account). */
export const WalletSchema: WireSchema<Wallet> = v.pipe(
  addressText,
  v.transform((text) => wallet(text)),
);

/** A wallet that can sign: its address must be a point on the ed25519 curve. */
export const TakerSchema: WireSchema<Wallet> = v.pipe(
  addressText,
  v.check((text) => isOnCurve(base58Decode(text) ?? new Uint8Array()), "address is off the curve"),
  v.transform((text) => wallet(text)),
);

/** Milliseconds since the Unix epoch: a non-negative safe integer. */
export const UnixMsSchema: WireSchema<UnixMs> = v.pipe(
  v.number(),
  v.check((n) => Number.isSafeInteger(n) && n >= 0, "not a time in ms"),
  v.transform((n) => unixMs(n)),
);

/** A transaction signature: base58 for 64 bytes. */
export const SignatureSchema: WireSchema<string> = v.pipe(
  v.string(),
  v.maxLength(88),
  v.check((text) => base58Decode(text)?.length === 64, "not a 64-byte base58 signature"),
);

export const DecimalsSchema: WireSchema<number> = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(MAX_DECIMALS),
  v.transform((n) => decimals(n)),
);

/** A non-negative safe integer count (not an amount). */
export const CountSchema: WireSchema<number> = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

/** Bounded free text. */
export function text(maxLength: number): WireSchema<string> {
  return v.pipe(v.string(), v.maxLength(maxLength));
}

/** An https URL without credentials. */
export const HttpsUrlSchema: WireSchema<string> = v.pipe(
  v.string(),
  v.maxLength(512),
  v.check((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  }, "not an https URL"),
);

/**
 * A picklist from a table that names every member of a union exactly once, so a member added
 * to the model's union fails to compile here until the wire accepts it too.
 */
export function picklistOf<U extends string>(
  table: Record<U, true>,
): v.PicklistSchema<U[], undefined> {
  return v.picklist(Object.keys(table) as U[]);
}
