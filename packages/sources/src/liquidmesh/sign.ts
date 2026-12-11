/**
 * LiquidMesh request authentication (`LM-API-KEY` + Ed25519-signed `Authorization: Bearer <jwt>`).
 * Every request is signed with a short-lived EdDSA JWT over `tim + METHOD + pathWithQuery + body`
 * (SHA-256 lowercase hex). Never log keys, tokens, or signed headers.
 * Source: https://docs.liquidmesh.io/docs/api-access-and-usage (2026-12-11).
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  timingSafeEqual,
} from "node:crypto";
import type { Secret } from "@upb/core/model/runtime";

/** Recommended JWT lifetime in seconds (api-access-and-usage: TTL <= 2 s). */
export const LIQUIDMESH_JWT_TTL_S = 2;

/** ASN.1 DER PKCS#8 header wrapping a raw 32-byte Ed25519 seed (RFC 8410). */
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

const BASE64_STD = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64_URL = /^[A-Za-z0-9_-]+={0,2}$/;

/** Decodes canonical base64 or base64url to exact bytes; null on invalid input. */
function decodeKeyBytes(encoded: string): Buffer | null {
  if (encoded.length === 0) return null;
  const isUrl = encoded.includes("-") || encoded.includes("_");
  if (isUrl) {
    if (!BASE64_URL.test(encoded)) return null;
    const raw = Buffer.from(encoded, "base64url");
    const stripped = encoded.replace(/=+$/, "");
    if (raw.toString("base64url") !== stripped) return null;
    return raw;
  }
  if (!BASE64_STD.test(encoded)) {
    // Also accept unpadded base64url strings containing only alphanumerics.
    if (!/^[A-Za-z0-9]+$/.test(encoded)) return null;
    const raw = Buffer.from(encoded, "base64url");
    return raw.toString("base64url") === encoded ? raw : null;
  }
  const raw = Buffer.from(encoded, "base64");
  return raw.toString("base64") === encoded ? raw : null;
}

/**
 * Parses a LiquidMesh Ed25519 private key from base64 or base64url:
 * - 32-byte raw seed (`PRIVATE_KEY_BASE64_SEED`), or
 * - 64-byte `seed || publicKey` (`PRIVATE_KEY_BASE64`), verifying the public half matches.
 * Returns null on any invalid encoding, length, or key mismatch (fail closed).
 */
export function parseEd25519PrivateKey(encoded: string): KeyObject | null {
  const bytes = decodeKeyBytes(encoded);
  if (bytes === null || (bytes.length !== 32 && bytes.length !== 64)) return null;
  let key: KeyObject;
  try {
    key = createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519_PREFIX, bytes.subarray(0, 32)]),
      format: "der",
      type: "pkcs8",
    });
  } catch {
    return null;
  }
  if (bytes.length === 64) {
    const derivedPub = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
    if (derivedPub.length !== 32 || !timingSafeEqual(derivedPub, bytes.subarray(32))) {
      return null;
    }
  }
  return key;
}

export interface LiquidMeshSignInput {
  readonly privateKey: KeyObject;
  readonly apiKey: string;
  readonly method: "GET" | "POST";
  /** Canonical path including `?query` when present (no scheme or host). */
  readonly pathWithQuery: string;
  /** Exact UTF-8 POST body string, or `""` for GET. */
  readonly body: string;
  /** Unix timestamp in milliseconds. */
  readonly nowMs: number;
}

function b64urlJson(value: object): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

/** Lowercase hex SHA-256 of `${nowMs}${method}${pathWithQuery}${body}`. */
export function liquidMeshMessageHash(
  nowMs: number,
  method: "GET" | "POST",
  pathWithQuery: string,
  body: string,
): string {
  return createHash("sha256")
    .update(`${nowMs}${method}${pathWithQuery}${body}`, "utf8")
    .digest("hex");
}

/** Signs one EdDSA JWT for a LiquidMesh API request. Never log the return value. */
export function signLiquidMeshJwt(input: LiquidMeshSignInput): string {
  if (!Number.isSafeInteger(input.nowMs) || input.nowMs < 0) {
    throw new RangeError("liquidmesh sign: nowMs must be a non-negative safe integer");
  }
  if (input.apiKey.length === 0) {
    throw new RangeError("liquidmesh sign: apiKey must be non-empty");
  }
  if (!input.pathWithQuery.startsWith("/")) {
    throw new RangeError("liquidmesh sign: pathWithQuery must start with '/'");
  }
  if (input.method === "GET" && input.body.length !== 0) {
    throw new RangeError("liquidmesh sign: GET request must have empty body");
  }
  const iat = Math.floor(input.nowMs / 1_000);
  const message = liquidMeshMessageHash(input.nowMs, input.method, input.pathWithQuery, input.body);
  const header = b64urlJson({ typ: "JWT", alg: "EdDSA" });
  const payload = b64urlJson({
    tim: input.nowMs,
    message,
    iss: input.apiKey,
    iat,
    exp: iat + LIQUIDMESH_JWT_TTL_S,
  });
  const signingInput = `${header}.${payload}`;
  const sig = sign(null, Buffer.from(signingInput, "ascii"), input.privateKey).toString(
    "base64url",
  );
  return `${signingInput}.${sig}`;
}

export interface LiquidMeshAuthInput {
  readonly key: Secret;
  readonly signingKey: KeyObject;
  readonly method: "GET" | "POST";
  readonly pathWithQuery: string;
  readonly body: string;
  readonly nowMs: number;
}

/** Auth headers for one LiquidMesh request. Never log the returned record. */
export function liquidMeshAuthHeaders(
  input: LiquidMeshAuthInput,
): Readonly<{ "LM-API-KEY": string; Authorization: string }> {
  const apiKey = input.key.reveal();
  const jwt = signLiquidMeshJwt({
    privateKey: input.signingKey,
    apiKey,
    method: input.method,
    pathWithQuery: input.pathWithQuery,
    body: input.body,
    nowMs: input.nowMs,
  });
  return {
    "LM-API-KEY": apiKey,
    Authorization: `Bearer ${jwt}`,
  };
}
