/**
 * RFC 8291 (`aes128gcm`) Web Push payload encryption and pluggable fetch transport
 * using Node's built-in `node:crypto` only.
 */
import { createCipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import type { UnixMs } from "@upb/core/model/amount";
import type { FetchFn } from "@upb/core/model/runtime";
import {
  buildVapidAuthHeader,
  type VapidConfig,
  validatePushEndpoint,
  validatePushKeys,
} from "./vapid";

/** Max RFC 8291 single-record plaintext: 4096 - 86 header - 1 delimiter - 16 GCM tag. */
export const MAX_PUSH_PLAINTEXT_BYTES = 3_993;
const RECORD_SIZE = 4_096;

export interface PushTarget {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export type PushSendResult =
  | { readonly ok: true; readonly status: number }
  | {
      readonly ok: false;
      readonly status: number;
      readonly gone: boolean;
      readonly retry: boolean;
    };

function hmacSha256(key: Buffer, data: Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** RFC 8291 (`aes128gcm`) payload encryption using `node:crypto`. */
export function encryptPushPayload(
  plaintext: Uint8Array,
  p256dh: string,
  auth: string,
  fixed?: { senderPrivateKey?: Uint8Array; salt?: Uint8Array },
): Buffer {
  if (plaintext.length > MAX_PUSH_PLAINTEXT_BYTES) {
    throw new RangeError("push payload exceeds RFC 8291 single-record limit");
  }
  const keys = validatePushKeys(p256dh, auth);
  if (!keys.ok) throw new RangeError(`invalid push keys: ${keys.reason}`);
  const sender = createECDH("prime256v1");
  if (fixed?.senderPrivateKey !== undefined) sender.setPrivateKey(fixed.senderPrivateKey);
  else sender.generateKeys();
  const senderPub = sender.getPublicKey();
  const secret = sender.computeSecret(keys.publicKey);
  const salt = fixed?.salt !== undefined ? Buffer.from(fixed.salt) : randomBytes(16);

  const prkKey = hmacSha256(keys.authSecret, secret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), keys.publicKey, senderPub]);
  const ikm = hmacSha256(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmacSha256(salt, ikm);
  const cek = hmacSha256(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmacSha256(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);

  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(senderPub.length, 20);
  return Buffer.concat([header, senderPub, body]);
}

/** Sends one encrypted Web Push notification via an injected `fetch` transport. */
export async function sendWebPush(
  target: PushTarget,
  payload: unknown,
  options: {
    vapid: VapidConfig;
    now: UnixMs;
    ttlSeconds?: number;
    urgency?: "very-low" | "low" | "normal" | "high";
    fetchFn?: FetchFn;
    signal?: AbortSignal;
  },
): Promise<PushSendResult> {
  if (!validatePushEndpoint(target.endpoint).ok) {
    return { ok: false, status: 0, gone: true, retry: false };
  }
  let encrypted: Buffer;
  try {
    encrypted = encryptPushPayload(
      Buffer.from(JSON.stringify(payload)),
      target.p256dh,
      target.auth,
    );
  } catch {
    return { ok: false, status: 0, gone: true, retry: false };
  }
  const { authorization } = buildVapidAuthHeader(options.vapid, target.endpoint, options.now);
  try {
    const res = await (options.fetchFn ?? fetch)(target.endpoint, {
      method: "POST",
      headers: {
        authorization,
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(Math.max(0, Math.floor(options.ttlSeconds ?? 3_600))),
        urgency: options.urgency ?? "normal",
      },
      body: new Uint8Array(encrypted),
      redirect: "manual",
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status };
    return {
      ok: false,
      status: res.status,
      gone: res.status === 404 || res.status === 410,
      retry: res.status === 429 || res.status >= 500,
    };
  } catch {
    return { ok: false, status: 0, gone: false, retry: true };
  }
}
