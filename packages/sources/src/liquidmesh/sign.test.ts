import { createHash, createPublicKey, verify } from "node:crypto";
import type { Secret } from "@upb/core/model/runtime";
import { describe, expect, it } from "vitest";
import {
  LIQUIDMESH_JWT_TTL_S,
  liquidMeshAuthHeaders,
  liquidMeshMessageHash,
  parseEd25519PrivateKey,
  signLiquidMeshJwt,
} from "./sign";

// RFC 8032 Section 7.1 Test Vector 1 (public test vector, never a live secret).
const RFC8032_SEED_HEX = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
const RFC8032_PUB_HEX = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";

// RFC 8032 Section 7.1 Test Vector 2 (public test vector).
const RFC8032_SEED2_HEX = "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb";
const RFC8032_PUB2_HEX = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function publicKeyFromHex(hex: string) {
  return createPublicKey({
    key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(hex, "hex")]),
    format: "der",
    type: "spki",
  });
}

function wrapSecret(value: string): Secret {
  return { reveal: () => value, toString: () => "***", toJSON: () => "***" };
}

describe("parseEd25519PrivateKey", () => {
  const seed = Buffer.from(RFC8032_SEED_HEX, "hex");
  const pub = Buffer.from(RFC8032_PUB_HEX, "hex");
  const full = Buffer.concat([seed, pub]);

  it("accepts 32-byte seed in base64url and base64, and 64-byte seed+pub in both encodings", () => {
    const variants = [
      seed.toString("base64url"),
      seed.toString("base64"),
      full.toString("base64url"),
      full.toString("base64"),
    ];
    for (const encoded of variants) {
      const key = parseEd25519PrivateKey(encoded);
      expect(key).not.toBeNull();
      if (key === null) continue;
      const derived = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
      expect(derived.toString("hex")).toBe(RFC8032_PUB_HEX);
    }
  });

  it("accepts RFC 8032 test vector 2 and derives its documented public key", () => {
    const seed2 = Buffer.from(RFC8032_SEED2_HEX, "hex");
    const pub2 = Buffer.from(RFC8032_PUB2_HEX, "hex");
    const key = parseEd25519PrivateKey(Buffer.concat([seed2, pub2]).toString("base64"));
    expect(key).not.toBeNull();
    if (key === null) return;
    const derived = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
    expect(derived.toString("hex")).toBe(RFC8032_PUB2_HEX);
  });

  it("refuses 64-byte keys whose public half does not match the seed", () => {
    const mismatched = Buffer.concat([seed, Buffer.from(RFC8032_PUB2_HEX, "hex")]);
    expect(parseEd25519PrivateKey(mismatched.toString("base64"))).toBeNull();
    expect(parseEd25519PrivateKey(mismatched.toString("base64url"))).toBeNull();
  });

  it("refuses empty, wrong-length, whitespace, and non-canonical encodings", () => {
    const bad = [
      "",
      "   ",
      Buffer.alloc(31).toString("base64"),
      Buffer.alloc(33).toString("base64"),
      Buffer.alloc(63).toString("base64"),
      Buffer.alloc(65).toString("base64"),
      ` ${seed.toString("base64")}`,
      `${seed.toString("base64")}\n`,
      // Non-canonical trailing bits in last base64 char of a 32-byte seed:
      `${seed.toString("base64").slice(0, -2)}B=`,
      // Mixed standard (+) and url (_) characters:
      `${seed.toString("base64url").slice(0, 10)}+_${seed.toString("base64url").slice(12)}`,
      "not!valid@base64",
    ];
    for (const value of bad) {
      expect(
        parseEd25519PrivateKey(value),
        `expected null for ${JSON.stringify(value)}`,
      ).toBeNull();
    }
  });
});

describe("signLiquidMeshJwt", () => {
  const seed = Buffer.from(RFC8032_SEED_HEX, "hex");
  const pub = Buffer.from(RFC8032_PUB_HEX, "hex");
  const keyFromSeed = parseEd25519PrivateKey(seed.toString("base64url"));
  const keyFromFull = parseEd25519PrivateKey(Buffer.concat([seed, pub]).toString("base64"));
  const publicKey = publicKeyFromHex(RFC8032_PUB_HEX);

  it("produces a verifiable EdDSA JWT for GET with query string matching RFC 8032 keypair", () => {
    if (keyFromSeed === null || keyFromFull === null) throw new Error("key parse failed");
    const nowMs = 1_797_000_000_456;
    const pathWithQuery =
      "/v1/sol/quote?inputToken=So11111111111111111111111111111111111111112&outputToken=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=100000000&userAddress=9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

    const jwtA = signLiquidMeshJwt({
      privateKey: keyFromSeed,
      apiKey: "pub-api-key-1",
      method: "GET",
      pathWithQuery,
      body: "",
      nowMs,
    });
    const jwtB = signLiquidMeshJwt({
      privateKey: keyFromFull,
      apiKey: "pub-api-key-1",
      method: "GET",
      pathWithQuery,
      body: "",
      nowMs,
    });
    // Ed25519 is deterministic; 32-byte seed and 64-byte seed+pub produce identical tokens.
    expect(jwtA).toBe(jwtB);

    const parts = jwtA.split(".");
    expect(parts).toHaveLength(3);
    const [h, p, s] = parts as [string, string, string];
    expect(JSON.parse(Buffer.from(h, "base64url").toString("utf8"))).toEqual({
      typ: "JWT",
      alg: "EdDSA",
    });
    const expectedHash = createHash("sha256")
      .update(`${nowMs}GET${pathWithQuery}`, "utf8")
      .digest("hex");
    expect(JSON.parse(Buffer.from(p, "base64url").toString("utf8"))).toEqual({
      tim: nowMs,
      message: expectedHash,
      iss: "pub-api-key-1",
      iat: 1_797_000_000,
      exp: 1_797_000_000 + LIQUIDMESH_JWT_TTL_S,
    });

    const sigBytes = Buffer.from(s, "base64url");
    expect(sigBytes.length).toBe(64);
    expect(verify(null, Buffer.from(`${h}.${p}`, "ascii"), publicKey, sigBytes)).toBe(true);
    // Wrong key fails verification.
    expect(
      verify(null, Buffer.from(`${h}.${p}`, "ascii"), publicKeyFromHex(RFC8032_PUB2_HEX), sigBytes),
    ).toBe(false);
  });

  it("hashes the exact raw POST JSON body into the JWT message claim", () => {
    if (keyFromSeed === null) throw new Error("key parse failed");
    const nowMs = 1_797_000_123_000;
    const rawBody =
      '{"userAddress":"9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM","slippageBps":50}';
    const headers = liquidMeshAuthHeaders({
      key: wrapSecret("lm-key-xyz"),
      signingKey: keyFromSeed,
      method: "POST",
      pathWithQuery: "/v1/sol/swap",
      body: rawBody,
      nowMs,
    });
    expect(headers["LM-API-KEY"]).toBe("lm-key-xyz");
    expect(headers.Authorization).toMatch(
      /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    );
    const token = headers.Authorization.slice("Bearer ".length);
    const [h, p, s] = token.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as {
      tim: number;
      message: string;
      iss: string;
      iat: number;
      exp: number;
    };
    expect(claims.message).toBe(liquidMeshMessageHash(nowMs, "POST", "/v1/sol/swap", rawBody));
    expect(claims.iss).toBe("lm-key-xyz");
    expect(claims.exp - claims.iat).toBe(2);
    expect(
      verify(null, Buffer.from(`${h}.${p}`, "ascii"), publicKey, Buffer.from(s, "base64url")),
    ).toBe(true);
  });

  it("refuses malformed inputs (bad timestamp, empty apiKey, bad path, GET with body)", () => {
    if (keyFromSeed === null) throw new Error("key parse failed");
    expect(() =>
      signLiquidMeshJwt({
        privateKey: keyFromSeed,
        apiKey: "k",
        method: "GET",
        pathWithQuery: "/v1/sol/quote",
        body: "",
        nowMs: -1,
      }),
    ).toThrow(/nowMs/);
    expect(() =>
      signLiquidMeshJwt({
        privateKey: keyFromSeed,
        apiKey: "",
        method: "GET",
        pathWithQuery: "/v1/sol/quote",
        body: "",
        nowMs: 1_000,
      }),
    ).toThrow(/apiKey/);
    expect(() =>
      signLiquidMeshJwt({
        privateKey: keyFromSeed,
        apiKey: "k",
        method: "GET",
        pathWithQuery: "v1/sol/quote",
        body: "",
        nowMs: 1_000,
      }),
    ).toThrow(/pathWithQuery/);
    expect(() =>
      signLiquidMeshJwt({
        privateKey: keyFromSeed,
        apiKey: "k",
        method: "GET",
        pathWithQuery: "/v1/sol/quote",
        body: "{}",
        nowMs: 1_000,
      }),
    ).toThrow(/GET/);
  });
});
