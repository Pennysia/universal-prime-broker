/**
 * Pure Node `node:crypto` VAPID (RFC 8292) ES256 JWT header builder and
 * strict HTTPS-only, SSRF-safe Web Push endpoint & key validator.
 */
import { createECDH, createPrivateKey, type KeyObject, sign } from "node:crypto";
import { isIP } from "node:net";
import type { UnixMs } from "@upb/core/model/amount";

const MAX_ENDPOINT_LENGTH = 1_024;
const DEFAULT_VAPID_TTL_S = 12 * 3_600;
const MAX_VAPID_TTL_S = 24 * 3_600;
const SUBJECT_RE = /^(mailto:[^\s@]+@[^\s@]+\.[^\s@]+|https:\/\/[^\s]+)$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan", ".corp"];

export interface VapidConfig {
  /** Base64url-encoded 65-byte uncompressed P-256 public key. */
  readonly publicKey: string;
  readonly privateKey: KeyObject;
  readonly subject: string;
}

export interface VapidRawInput {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

export type EndpointValidation = { ok: true; url: URL } | { ok: false; reason: string };

const toB64Url = (buf: Uint8Array): string => Buffer.from(buf).toString("base64url");
const fromB64Url = (text: string): Buffer | null =>
  B64URL_RE.test(text) ? Buffer.from(text, "base64url") : null;

function classifyIpv4(host: string): string {
  const parts = host.split(".").map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return "ip_literal";
  }
  const [a = 0, b = 0] = parts;
  if (a === 127) return "loopback_ip";
  if (a === 0) return "unspecified_ip";
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
    return "private_ip";
  }
  if (a === 169 && b === 254) return "link_local_ip";
  if (a === 100 && b >= 64 && b <= 127) return "cgnat_ip";
  return a >= 224 ? "reserved_ip" : "ip_literal";
}

function classifyIpv6(raw: string): string {
  const host = raw.toLowerCase();
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return "loopback_ip";
  if (host === "::" || host === "0:0:0:0:0:0:0:0") return "unspecified_ip";
  if (/^fe[89ab]/.test(host)) return "link_local_ip";
  if (host.startsWith("fc") || host.startsWith("fd")) return "private_ip";
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice(7);
    if (isIP(mapped) === 4) return classifyIpv4(mapped);
  }
  return "ip_literal";
}

/** Validates a Web Push endpoint URL: HTTPS only, default port, no credentials, SSRF-safe. */
export function validatePushEndpoint(endpoint: string): EndpointValidation {
  if (endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) {
    return { ok: false, reason: "endpoint_length" };
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "https_required" };
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "credentials_forbidden" };
  }
  if (url.port !== "") return { ok: false, reason: "custom_port_forbidden" };

  const rawHost = url.hostname.toLowerCase();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  const ipKind = isIP(host);
  if (ipKind === 4) return { ok: false, reason: classifyIpv4(host) };
  if (ipKind === 6) return { ok: false, reason: classifyIpv6(host) };
  if (host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, reason: "private_host" };
  }
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((l) => !DNS_LABEL_RE.test(l))) {
    return { ok: false, reason: "invalid_hostname" };
  }
  if (/^\d+$/.test(labels[labels.length - 1] ?? "")) return { ok: false, reason: "ip_literal" };
  return { ok: true, url };
}

/** Validates subscriber P-256 public key (65 bytes, on-curve) and 16-byte auth secret. */
export function validatePushKeys(
  p256dh: string,
  auth: string,
): { ok: true; publicKey: Buffer; authSecret: Buffer } | { ok: false; reason: string } {
  const pub = fromB64Url(p256dh);
  const authBuf = fromB64Url(auth);
  if (pub === null || pub.length !== 65 || pub[0] !== 0x04) {
    return { ok: false, reason: "invalid_p256dh" };
  }
  if (authBuf === null || authBuf.length !== 16) return { ok: false, reason: "invalid_auth" };
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    ecdh.computeSecret(pub);
  } catch {
    return { ok: false, reason: "invalid_p256dh_curve" };
  }
  return { ok: true, publicKey: pub, authSecret: authBuf };
}

/** Loads a VAPID key pair and verifies public point matches private scalar (fail closed). */
export function loadVapidConfig(input: VapidRawInput | null | undefined): VapidConfig | null {
  if (input === null || input === undefined) return null;
  const pub = input.publicKey.trim();
  const priv = input.privateKey.trim();
  const subject = input.subject.trim();
  if (!SUBJECT_RE.test(subject)) return null;
  const point = fromB64Url(pub);
  const scalar = fromB64Url(priv);
  if (point === null || point.length !== 65 || point[0] !== 0x04) return null;
  if (scalar === null || scalar.length !== 32) return null;
  try {
    const derived = createECDH("prime256v1");
    derived.setPrivateKey(scalar);
    if (!derived.getPublicKey().equals(point)) return null;
    const privateKey = createPrivateKey({
      key: {
        kty: "EC",
        crv: "P-256",
        d: priv,
        x: toB64Url(point.subarray(1, 33)),
        y: toB64Url(point.subarray(33, 65)),
      },
      format: "jwk",
    });
    return { publicKey: pub, privateKey, subject };
  } catch {
    return null;
  }
}

/** Generates a fresh P-256 VAPID key pair. */
export function generateVapidConfig(subject: string): VapidConfig {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const rawPriv = ecdh.getPrivateKey();
  const paddedPriv =
    rawPriv.length < 32 ? Buffer.concat([Buffer.alloc(32 - rawPriv.length), rawPriv]) : rawPriv;
  const config = loadVapidConfig({
    publicKey: toB64Url(ecdh.getPublicKey()),
    privateKey: toB64Url(paddedPriv),
    subject,
  });
  if (config === null) throw new RangeError("generateVapidConfig: invalid subject");
  return config;
}

/** Builds RFC 8292 `Authorization: vapid t=<jwt>, k=<pub>` signed with ES256 (P-256). */
export function buildVapidAuthHeader(
  vapid: VapidConfig,
  endpoint: string,
  nowMs: UnixMs,
  ttlSeconds: number = DEFAULT_VAPID_TTL_S,
): { authorization: string; jwt: string; audience: string; exp: number } {
  const checked = validatePushEndpoint(endpoint);
  if (!checked.ok) throw new RangeError(`invalid push endpoint: ${checked.reason}`);
  const boundedTtl = Math.max(60, Math.min(MAX_VAPID_TTL_S, Math.floor(ttlSeconds)));
  const exp = Math.floor(nowMs / 1_000) + boundedTtl;
  const audience = checked.url.origin;
  const head = toB64Url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = toB64Url(Buffer.from(JSON.stringify({ aud: audience, exp, sub: vapid.subject })));
  const signingInput = `${head}.${claims}`;
  const sig = sign("sha256", Buffer.from(signingInput), {
    key: vapid.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${signingInput}.${toB64Url(sig)}`;
  return { authorization: `vapid t=${jwt}, k=${vapid.publicKey}`, jwt, audience, exp };
}
