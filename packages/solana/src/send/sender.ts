/**
 * Helius Sender (design 5.4): JSON-RPC sendTransaction to the Sender URL, keyless at 1 req/s
 * per IP or keyed at 50 req/s (20 ms spacing), with the same flags as the RPC (skipPreflight
 * true, maxRetries 0). It has its own pacer, and a send that would have to wait is skipped
 * rather than delayed: the RPC path carries the same bytes. The URL may carry a key; only its
 * origin is logged.
 */
import type { Clock, FetchFn, Logger, SecretUrl, Timers } from "@upb/core/model/runtime";
import { createCaller } from "../rpc/batch";
import { createPacer, type PaceLimits } from "../rpc/pace";
import { sendTransaction } from "../rpc/send";
import { createTransport } from "../rpc/transport";
import type { UpstreamCounters } from "../types";

/** Keyless Sender: 1 request per second per IP; never queue a send behind another. */
export const SENDER_LIMITS: Readonly<PaceLimits> = Object.freeze({
  windowMs: 1_000,
  overall: 1,
  perMethod: 1,
  backOffMs: 5_000,
  maxWaitMs: 0,
});

/** Keyed Helius Sender: up to 50 req/s (20 ms interval); never queue a send behind another. */
export const SENDER_KEYED_LIMITS: Readonly<PaceLimits> = Object.freeze({
  windowMs: 1_000,
  overall: 50,
  perMethod: 50,
  spacingMs: Object.freeze({ sendTransaction: 20 }),
  backOffMs: 5_000,
  maxWaitMs: 0,
});

/** Sender's documented answer time is well under this; a slow send is retried by the settler. */
export const SENDER_TIMEOUT_MS = 8_000;

const API_KEY_PARAMS = new Set(["api-key", "apikey", "api_key"]);

/** True when the Sender URL carries a non-empty API key query parameter (e.g. `api-key`). */
export function hasSenderApiKey(url: SecretUrl): boolean {
  const parsed = url.reveal();
  for (const [name, value] of parsed.searchParams) {
    if (API_KEY_PARAMS.has(name.toLowerCase()) && value.trim().length > 0) return true;
  }
  return false;
}

/**
 * Derives the Helius Sender Max URL (multi-path: Helius + Jito + Harmonic + Rakurai) from a
 * configured `swqos_only=true` Sender URL by removing `swqos_only`. Returns null if the URL
 * did not carry `swqos_only` (already multi-path).
 */
export function deriveSenderMaxUrl(url: SecretUrl): SecretUrl | null {
  const parsed = new URL(url.reveal().toString());
  if (!parsed.searchParams.has("swqos_only")) return null;
  parsed.searchParams.delete("swqos_only");
  const next = new URL(parsed.toString());
  return {
    origin: next.origin,
    reveal: () => next,
    toJSON: () => next.origin,
  };
}

export interface Sender {
  readonly origin: string;
  /** True when the Sender URL carries an API key (50 req/s tier); false when keyless (1 req/s). */
  readonly keyed?: boolean;
  /** True when a dedicated Sender Max multi-path route is available for `mev_protect` orders. */
  readonly supportsMax?: boolean;
  /** Returns the transaction's signature; throws ApiError. */
  send(wire: Uint8Array): Promise<string>;
  /** Sends via Helius Sender Max (Helius + Jito + Harmonic + Rakurai); requires 0.001 SOL tip. */
  sendMax?(wire: Uint8Array): Promise<string>;
  counters(): Readonly<UpstreamCounters>;
}

/** Concrete Sender returned by createSender, always carrying `keyed`. */
export interface SenderClient extends Sender {
  readonly keyed: boolean;
}

export interface SenderOptions {
  url: SecretUrl;
  fetch: FetchFn;
  clock: Clock;
  timers: Timers;
  log: Logger;
  /** Optional pace limit override; defaults to SENDER_KEYED_LIMITS or SENDER_LIMITS. */
  limits?: PaceLimits;
}

export function createSender(options: SenderOptions): SenderClient {
  const keyed = hasSenderApiKey(options.url);
  if (!keyed) options.log.warn("boot.unwired", { part: "sender_keyless" });
  const transport = createTransport({ ...options, timeoutMs: SENDER_TIMEOUT_MS });
  const pacer = createPacer({
    clock: options.clock,
    timers: options.timers,
    limits: options.limits ?? (keyed ? SENDER_KEYED_LIMITS : SENDER_LIMITS),
  });
  const caller = createCaller({ transport, pacer });
  const maxUrl = deriveSenderMaxUrl(options.url);
  const maxCaller =
    maxUrl === null
      ? caller
      : createCaller({
          transport: createTransport({ ...options, url: maxUrl, timeoutMs: SENDER_TIMEOUT_MS }),
          pacer,
        });
  return {
    origin: transport.origin,
    keyed,
    supportsMax: true,
    send: (wire) => sendTransaction(caller, wire),
    sendMax: (wire) => sendTransaction(maxCaller, wire),
    counters: () => {
      const a = caller.counters();
      if (maxCaller === caller) return a;
      const b = maxCaller.counters();
      return {
        calls: a.calls + b.calls,
        rateLimited: a.rateLimited + b.rateLimited,
        errors: a.errors + b.errors,
      };
    },
  };
}
