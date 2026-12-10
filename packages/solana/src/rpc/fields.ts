/**
 * Field readers for RPC results: each returns the typed value or throws a bad_response
 * ApiError, so a malformed answer is never read as a default.
 */
import { type Address, address, isAddress } from "@solana/kit";
import { ApiError } from "@upb/core/model/errors";
import { exactInt, type JsonExact, type JsonObject } from "../json";

export function badResponse(method: string, what: string): ApiError {
  return new ApiError("upstream_unavailable", "Solana RPC gave an unexpected answer", {
    method,
    reason: "bad_response",
    field: what,
  });
}

export function isObj(value: JsonExact | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function obj(value: JsonExact | undefined, method: string, what: string): JsonObject {
  if (!isObj(value)) throw badResponse(method, what);
  return value;
}

export function arr(value: JsonExact | undefined, method: string, what: string): JsonExact[] {
  if (!Array.isArray(value)) throw badResponse(method, what);
  return value;
}

export function str(value: JsonExact | undefined, method: string, what: string): string {
  if (typeof value !== "string") throw badResponse(method, what);
  return value;
}

/** A non-negative exact integer (throws AmountUnsafeError on the unsafe marker). */
export function uint(value: JsonExact | undefined, method: string, what: string): bigint {
  const n = exactInt(value);
  if (n === null || n < 0n) throw badResponse(method, what);
  return n;
}

/** A small non-negative integer that fits a number (indexes, counts, decimals). */
export function small(value: JsonExact | undefined, method: string, what: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw badResponse(method, what);
  }
  return value;
}

export function addr(value: JsonExact | undefined, method: string, what: string): Address {
  if (typeof value !== "string" || !isAddress(value)) throw badResponse(method, what);
  return address(value);
}

/** Unix seconds (as the RPC gives blockTime) to ms; null stays null. */
export function blockTimeMs(value: JsonExact | undefined, method: string): number | null {
  if (value === null || value === undefined) return null;
  return small(value, method, "blockTime") * 1000;
}
