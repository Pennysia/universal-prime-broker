/**
 * Secret holders: the value is kept in a closure, so printing, logging, JSON or util.inspect
 * can only ever show "***" (or, for a URL, its origin).
 */
import { inspect } from "node:util";
import type { Secret, SecretUrl } from "@upb/core/model/runtime";

const MASK = "***";

export function secret(value: string): Secret {
  return Object.freeze({
    reveal: () => value,
    toString: () => MASK,
    toJSON: () => MASK,
    [inspect.custom]: () => MASK,
  });
}

/** True for https URLs, and for http only on localhost or 127.0.0.1 (a local node). */
export function isAllowedUrl(url: URL): boolean {
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

/** A URL that may carry a key in its path or query; only its origin is ever shown. */
export function secretUrl(text: string): SecretUrl {
  const parsed = new URL(text);
  if (!isAllowedUrl(parsed)) throw new RangeError("must be https (or http on localhost)");
  if (parsed.username !== "" || parsed.password !== "") {
    throw new RangeError("must not carry user:password");
  }
  const href = parsed.href;
  const origin = parsed.origin;
  const masked = `${origin}/${MASK}`;
  return Object.freeze({
    reveal: () => new URL(href),
    origin,
    toString: () => masked,
    toJSON: () => masked,
    [inspect.custom]: () => masked,
  });
}
