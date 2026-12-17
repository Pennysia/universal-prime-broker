/**
 * Optional Sanctum Gateway multi-rail transaction failover client (`tpg.sanctum.so`).
 * Dispatches signed wire transactions via JSON-RPC `sendTransaction` across Sanctum's
 * multi-RPC + SWQOS + Jito delivery rails with automatic tip-refund routing.
 * 100% optional: when `SANCTUM_GATEWAY_URL` is unset, zero requests are made.
 */
import { ApiError } from "@upb/core/model/errors";
import type { FetchFn, Secret, SecretUrl } from "@upb/core/model/runtime";
import { firstSignature } from "../rpc/send";
import type { UpstreamCounters } from "../types";

export const GATEWAY_TIMEOUT_MS = 8_000;

export interface SanctumGateway {
  readonly origin: string;
  /** Sends signed wire bytes via Sanctum Gateway JSON-RPC `sendTransaction`. */
  send(wire: Uint8Array): Promise<string>;
  counters(): Readonly<UpstreamCounters>;
}

export interface SanctumGatewayOptions {
  readonly url: SecretUrl;
  readonly apiKey?: Secret | null;
  readonly fetch: FetchFn;
  readonly timeoutMs?: number;
}

export function createSanctumGateway(options: SanctumGatewayOptions): SanctumGateway {
  const timeoutMs = options.timeoutMs ?? GATEWAY_TIMEOUT_MS;
  let calls = 0;
  let rateLimited = 0;
  let errors = 0;

  return {
    origin: options.url.origin,
    async send(wire: Uint8Array): Promise<string> {
      const expectedSig = firstSignature(wire);
      calls += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const headers: Record<string, string> = {
          "content-type": "application/json",
          accept: "application/json",
        };
        if (options.apiKey != null) {
          headers["authorization"] = `Bearer ${options.apiKey.reveal()}`;
        }
        const res = await options.fetch(options.url.reveal().toString(), {
          method: "POST",
          headers,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "sendTransaction",
            params: [
              Buffer.from(wire).toString("base64"),
              { encoding: "base64", skipPreflight: true },
            ],
          }),
          signal: controller.signal,
        });
        if (res.status === 429) {
          rateLimited += 1;
          errors += 1;
          throw new ApiError("upstream_unavailable", "Sanctum Gateway rate limited", {
            reason: "rate_limited",
          });
        }
        const json = (await res.json().catch(() => null)) as {
          result?: unknown;
          error?: { code?: number; message?: string };
        } | null;
        if (!res.ok || json === null || json.error !== undefined) {
          errors += 1;
          throw new ApiError("upstream_unavailable", "Sanctum Gateway rejected transaction", {
            reason: json?.error !== undefined ? "rpc_error" : "http_error",
            ...(typeof json?.error?.code === "number" ? { code: json.error.code } : {}),
          });
        }
        return typeof json.result === "string" && json.result.length > 0
          ? json.result
          : expectedSig;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        errors += 1;
        throw new ApiError("upstream_unavailable", "Sanctum Gateway unreachable", {
          reason: "network",
        });
      } finally {
        clearTimeout(timer);
      }
    },
    counters: () => ({ calls, rateLimited, errors }),
  };
}
