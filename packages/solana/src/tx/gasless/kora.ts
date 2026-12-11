/**
 * Kora JSON-RPC client for co-signing and sending sponsored Solana transactions.
 * Uses an injected HTTP transport (zero direct I/O in tx/), strict JSON-RPC validation,
 * timeout enforcement, exact-bytes message integrity verification, and WebCrypto Ed25519
 * verification of the fee payer signature. Never logs secrets or URL credentials.
 */
import {
  type Address,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from "@solana/kit";
import { base58Decode } from "@upb/core/model/base58";
import type { FetchFn, Logger } from "@upb/core/model/runtime";
import type { GaslessConfig } from "./types";
import { isZeroSig, type ParsedWireTx, parseWireTx, SIGNATURE_LEN, sameBytes } from "./wire";

const DEFAULT_TIMEOUT_MS = 8_000;

export type KoraErrorReason =
  | "gasless_disabled"
  | "invalid_url"
  | "invalid_transaction"
  | "http_error"
  | "rpc_error"
  | "invalid_response"
  | "signer_mismatch"
  | "message_mismatch"
  | "invalid_signature"
  | "unreachable";

export type KoraSignResult =
  | { readonly ok: true; readonly signedTransaction: string; readonly signerPubkey: Address }
  | { readonly ok: false; readonly reason: KoraErrorReason; readonly detail: string };

export type KoraSendResult =
  | { readonly ok: true; readonly signature: string; readonly signedTransaction: string | null }
  | { readonly ok: false; readonly reason: KoraErrorReason; readonly detail: string };

export interface KoraClientOptions {
  readonly config: Pick<GaslessConfig, "enabled" | "koraUrl" | "koraApiKey" | "feePayerAddress">;
  /** Injected HTTP transport (e.g. globalThis.fetch from composition root or test double). */
  readonly transport: FetchFn;
  readonly timeoutMs?: number;
  readonly log?: Logger;
}

export interface KoraClient {
  signTransactionAsFeePayer(txBase64: string, signal?: AbortSignal): Promise<KoraSignResult>;
  signAndSendSponsored(txBase64: string, signal?: AbortSignal): Promise<KoraSendResult>;
}

function validateKoraUrl(rawUrl: string): URL | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const local =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1";
  return url.protocol === "https:" || (url.protocol === "http:" && local) ? url : null;
}

async function verifyCoSigned(
  before: ParsedWireTx,
  signedBase64: string,
  expectedFeePayer: Address,
): Promise<{ ok: true } | { ok: false; reason: KoraErrorReason; detail: string }> {
  const after = parseWireTx(signedBase64);
  if (after === null) {
    return {
      ok: false,
      reason: "invalid_response",
      detail: "Kora returned a malformed transaction",
    };
  }
  if (after.sigCount !== before.sigCount || !sameBytes(after.message, before.message)) {
    return {
      ok: false,
      reason: "message_mismatch",
      detail: "Kora altered transaction message bytes",
    };
  }
  if (after.feePayer !== expectedFeePayer) {
    return { ok: false, reason: "signer_mismatch", detail: "Fee payer does not match config" };
  }
  for (let i = 1; i < before.sigCount; i += 1) {
    const prevSig = before.signatures[i];
    const nextSig = after.signatures[i];
    if (prevSig === undefined || nextSig === undefined) {
      return { ok: false, reason: "message_mismatch", detail: "Signature slot missing" };
    }
    if (!isZeroSig(prevSig) && !sameBytes(prevSig, nextSig)) {
      return {
        ok: false,
        reason: "message_mismatch",
        detail: "Kora modified an existing signature",
      };
    }
  }
  const feePayerSig = after.signatures[0];
  if (feePayerSig === undefined || isZeroSig(feePayerSig)) {
    return { ok: false, reason: "invalid_signature", detail: "Fee payer signature slot is empty" };
  }
  let valid = false;
  try {
    const key = await getPublicKeyFromAddress(expectedFeePayer);
    valid = await verifySignature(key, signatureBytes(feePayerSig), before.message);
  } catch {
    valid = false;
  }
  return valid
    ? { ok: true }
    : { ok: false, reason: "invalid_signature", detail: "Fee payer Ed25519 verification failed" };
}

function isValidTxSignature(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 64 || value.length > 100) return false;
  const decoded = base58Decode(value);
  return decoded !== null && decoded.length === SIGNATURE_LEN;
}

export function createKoraClient(options: KoraClientOptions): KoraClient {
  const { config, transport, log } = options;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let rpcId = 0;

  async function callRpc(
    method: "signTransaction" | "signAndSendTransaction",
    txBase64: string,
    callerSignal?: AbortSignal,
  ): Promise<
    | { ok: true; result: Record<string, unknown> }
    | { ok: false; reason: KoraErrorReason; detail: string }
  > {
    if (!config.enabled) {
      return { ok: false, reason: "gasless_disabled", detail: "Gasless sponsorship is disabled" };
    }
    const url = validateKoraUrl(config.koraUrl);
    if (url === null) {
      return { ok: false, reason: "invalid_url", detail: "Kora URL must be https or localhost" };
    }
    rpcId += 1;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (config.koraApiKey != null) headers["x-api-key"] = config.koraApiKey.reveal();

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal =
      callerSignal === undefined ? timeoutSignal : AbortSignal.any([callerSignal, timeoutSignal]);

    let res: Response;
    try {
      res = await transport(url.toString(), {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: rpcId,
          method,
          params: { transaction: txBase64, sig_verify: false },
        }),
        signal,
      });
    } catch {
      log?.warn("rpc.kora_unreachable", { origin: url.origin, method });
      return { ok: false, reason: "unreachable", detail: "Kora node unreachable or timed out" };
    }
    if (!res.ok) {
      log?.warn("rpc.kora_http_error", { origin: url.origin, method, status: res.status });
      return { ok: false, reason: "http_error", detail: `Kora HTTP ${res.status}` };
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { ok: false, reason: "invalid_response", detail: "Kora response was not valid JSON" };
    }
    if (typeof body !== "object" || body === null) {
      return { ok: false, reason: "invalid_response", detail: "Kora response must be an object" };
    }
    const rec = body as Record<string, unknown>;
    if (rec["jsonrpc"] !== "2.0") {
      return { ok: false, reason: "invalid_response", detail: "Missing jsonrpc 2.0 envelope" };
    }
    if (rec["error"] !== undefined && rec["error"] !== null) {
      log?.warn("rpc.kora_refused", { origin: url.origin, method });
      return { ok: false, reason: "rpc_error", detail: "Kora node refused the transaction" };
    }
    const result = rec["result"];
    if (typeof result !== "object" || result === null) {
      return { ok: false, reason: "invalid_response", detail: "Kora result missing" };
    }
    return { ok: true, result: result as Record<string, unknown> };
  }

  return {
    async signTransactionAsFeePayer(txBase64, signal) {
      const before = parseWireTx(txBase64);
      if (before === null || before.feePayer !== config.feePayerAddress) {
        return {
          ok: false,
          reason: "invalid_transaction",
          detail: "Input transaction is malformed or has mismatched fee payer",
        };
      }
      const rpc = await callRpc("signTransaction", txBase64, signal);
      if (!rpc.ok) return rpc;
      const signed = rpc.result["signed_transaction"];
      if (typeof signed !== "string") {
        return { ok: false, reason: "invalid_response", detail: "Missing signed_transaction" };
      }
      if (rpc.result["signer_pubkey"] !== config.feePayerAddress) {
        return { ok: false, reason: "signer_mismatch", detail: "Kora signer_pubkey mismatch" };
      }
      const verified = await verifyCoSigned(before, signed, config.feePayerAddress);
      if (!verified.ok) return verified;
      return { ok: true, signedTransaction: signed, signerPubkey: config.feePayerAddress };
    },

    async signAndSendSponsored(txBase64, signal) {
      const before = parseWireTx(txBase64);
      if (before === null || before.feePayer !== config.feePayerAddress) {
        return {
          ok: false,
          reason: "invalid_transaction",
          detail: "Input transaction is malformed or has mismatched fee payer",
        };
      }
      const rpc = await callRpc("signAndSendTransaction", txBase64, signal);
      if (!rpc.ok) return rpc;
      const sig = rpc.result["signature"];
      if (!isValidTxSignature(sig)) {
        return { ok: false, reason: "invalid_response", detail: "Missing valid signature" };
      }
      const signed = rpc.result["signed_transaction"];
      if (typeof signed === "string") {
        const verified = await verifyCoSigned(before, signed, config.feePayerAddress);
        if (!verified.ok) return verified;
        return { ok: true, signature: sig, signedTransaction: signed };
      }
      return { ok: true, signature: sig, signedTransaction: null };
    },
  };
}
