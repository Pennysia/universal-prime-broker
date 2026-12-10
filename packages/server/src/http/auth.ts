/**
 * Internal routes need `Authorization: Bearer <INTERNAL_TOKEN>`. Both sides are hashed with
 * SHA-256 and compared with timingSafeEqual, so neither the length nor a prefix of the token
 * leaks through timing. With no token configured, internal routes answer 503: fail closed.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "@upb/core/model/errors";
import type { Secret } from "@upb/core/model/runtime";

/** Longest Authorization header we hash; anything longer is refused unread. */
const MAX_HEADER = 1024;
const BEARER = /^Bearer ([\x21-\x7e]+)$/;

const sha256 = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();

/** Returns null when the request may pass, or the error to send. */
export type InternalCheck = (request: Request) => ApiError | null;

export function internalAuth(token: Secret | null): InternalCheck {
  if (token === null) {
    return () => new ApiError("unavailable", "internal token not configured");
  }
  const expected = sha256(token.reveal());
  return (request) => {
    const header = request.headers.get("authorization");
    if (header === null || header.length > MAX_HEADER) {
      return new ApiError("unauthorized", "missing bearer");
    }
    const presented = BEARER.exec(header)?.[1];
    if (presented === undefined) return new ApiError("unauthorized", "not a bearer");
    return timingSafeEqual(sha256(presented), expected)
      ? null
      : new ApiError("unauthorized", "wrong bearer");
  };
}
