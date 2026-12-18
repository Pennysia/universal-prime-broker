/**
 * Executable cross-chain bridge deposit address & live settlement status tracking:
 * - POST /api/v1/intents/deposit-address — Relay `useDepositAddress: true` EVM -> Solana USDC
 * - GET  /api/v1/intents/status          — Live Relay v3 / deBridge DLN settlement status polling
 *
 * Verified live against Relay v2/v3 and deBridge DLN on 2026-12-19.
 */
import { isAddress, type UnixMs } from "@upb/core/model/amount";
import { ApiError } from "@upb/core/model/errors";
import type { Clock, FetchFn, Secret } from "@upb/core/model/runtime";
import { findIntentChain, type IntentChainId } from "./chains";

export const RELAY_QUOTE_V2_URL = "https://api.relay.link/quote/v2";
export const RELAY_STATUS_V3_URL = "https://api.relay.link/intents/status/v3";
export const DEBRIDGE_STATUS_BASE_URL = "https://dln.debridge.finance/v1.0/dln/order";
const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_RELAY_CHAIN_ID = 792703809;
const EVM_ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_EVM_ADDR = "0x0000000000000000000000000000000000000000";
const REQ_ID_RE = /^0x[0-9a-fA-F]{16,128}$|^[A-Za-z0-9_-]{8,128}$/;

export interface BridgeDepositRequest {
  readonly fromChain: IntentChainId;
  /** Raw integer string in source USDC decimals (6 on EVM L2s/Ethereum, 18 on BSC). */
  readonly amount: string;
  /** Destination Pennysia Solana wallet address. */
  readonly recipient: string;
  /** Source-chain EVM refund address if the bridge fails/expires. */
  readonly refundTo: string;
}

export interface BridgeDepositResponse {
  readonly solver: "relay";
  readonly requestId: string;
  readonly depositAddress: string;
  readonly fromChain: IntentChainId;
  readonly fromChainId: number;
  readonly fromToken: string;
  readonly amountInRaw: string;
  readonly expectedOutRaw: string | null;
  readonly feeUsd: string | null;
  readonly etaSec: number | null;
  readonly observedAt: UnixMs;
}

export type BridgeStatusSolver = "relay" | "debridge";

export interface BridgeStatusResponse {
  readonly solver: BridgeStatusSolver;
  readonly requestId: string;
  readonly status:
    | "waiting"
    | "pending"
    | "submitted"
    | "success"
    | "refunded"
    | "failed"
    | "unknown";
  readonly inTxHash: string | null;
  readonly outTxHash: string | null;
  readonly revertReason: string | null;
  readonly observedAt: UnixMs;
}

export interface BridgeExecDeps {
  readonly fetchFn: FetchFn;
  readonly clock: Clock;
  readonly relayApiKey?: Secret | null;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function extractRelayDeposit(
  body: unknown,
  originTokenAddress: string,
): {
  readonly requestId: string;
  readonly depositAddress: string;
  readonly expectedOutRaw: string | null;
  readonly feeUsd: string | null;
  readonly etaSec: number | null;
} | null {
  const root = asObj(body);
  if (root === null) return null;
  const steps = Array.isArray(root["steps"]) ? root["steps"] : [];
  let requestId: string | null = null;
  let depositAddress: string | null = null;
  for (const rawStep of steps) {
    const step = asObj(rawStep);
    if (step === null) continue;
    if (typeof step["requestId"] === "string" && requestId === null) requestId = step["requestId"];
    // Only trust an explicit `depositAddress` from a deposit step (never fall back to
    // `items[].data.to`, which is an ERC-20 token or router contract that burns plain transfers).
    const stepId = typeof step["id"] === "string" ? step["id"].toLowerCase() : null;
    if (stepId !== null && stepId !== "deposit") continue;
    if (depositAddress !== null) continue;
    const dep = step["depositAddress"];
    if (typeof dep === "string" && EVM_ADDR_RE.test(dep)) {
      depositAddress = dep;
    } else {
      const depObj = asObj(dep);
      if (typeof depObj?.["address"] === "string" && EVM_ADDR_RE.test(depObj["address"])) {
        depositAddress = depObj["address"];
      }
    }
  }
  if (requestId === null || depositAddress === null) return null;
  const depLower = depositAddress.toLowerCase();
  if (depLower === ZERO_EVM_ADDR || depLower === originTokenAddress.toLowerCase()) return null;
  const details = asObj(root["details"]);
  const curOut = asObj(details?.["currencyOut"]);
  const outAmt =
    typeof curOut?.["amount"] === "string" && /^\d+$/.test(curOut["amount"])
      ? curOut["amount"]
      : null;
  const eta =
    typeof details?.["timeEstimate"] === "number" && Number.isFinite(details["timeEstimate"])
      ? Math.max(1, Math.round(details["timeEstimate"]))
      : null;
  const fees = asObj(root["fees"]);
  const relayer = asObj(fees?.["relayer"]);
  const gas = asObj(fees?.["gas"]);
  const feeTotal =
    (Number(relayer?.["amountUsd"] ?? 0) || 0) + (Number(gas?.["amountUsd"] ?? 0) || 0);
  return {
    requestId,
    depositAddress,
    expectedOutRaw: outAmt,
    feeUsd: feeTotal > 0 ? feeTotal.toFixed(2) : null,
    etaSec: eta,
  };
}

/** Requests a deterministic Relay EVM deposit address that settles into Solana USDC. */
export async function createBridgeDepositAddress(
  deps: BridgeExecDeps,
  req: BridgeDepositRequest,
  signal: AbortSignal,
): Promise<BridgeDepositResponse> {
  const from = findIntentChain(req.fromChain);
  if (from === null || from.kind !== "evm") {
    throw new ApiError("bad_request", "Source chain must be a supported EVM network");
  }
  if (!isAddress(req.recipient)) {
    throw new ApiError("bad_request", "recipient must be a valid Solana address");
  }
  if (!EVM_ADDR_RE.test(req.refundTo)) {
    throw new ApiError("bad_request", "refundTo must be a valid 0x EVM address");
  }
  if (!/^[1-9]\d{0,30}$/.test(req.amount)) {
    throw new ApiError("bad_request", "amount must be a positive canonical integer string");
  }
  if (deps.relayApiKey == null) {
    throw new ApiError(
      "unavailable",
      "Relay deposit-address bridging is not configured on this server",
      {
        reason: "relay_key_missing",
      },
    );
  }

  const res = await deps.fetchFn(RELAY_QUOTE_V2_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "x-api-key": deps.relayApiKey.reveal(),
    },
    body: JSON.stringify({
      user: req.refundTo,
      recipient: req.recipient,
      refundTo: req.refundTo,
      originChainId: from.relay,
      destinationChainId: SOLANA_RELAY_CHAIN_ID,
      originCurrency: from.usdc,
      destinationCurrency: SOLANA_USDC,
      amount: req.amount,
      tradeType: "EXACT_INPUT",
      useDepositAddress: true,
    }),
    signal,
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const msg =
      typeof body?.["message"] === "string" ? body["message"] : `Relay HTTP ${res.status}`;
    throw new ApiError(
      res.status === 401 || res.status === 403 ? "unavailable" : "upstream_unavailable",
      msg,
    );
  }
  const parsed = extractRelayDeposit(body, from.usdc);
  if (parsed === null) {
    throw new ApiError("upstream_unavailable", "Relay did not return a valid deposit address");
  }
  return {
    solver: "relay",
    requestId: parsed.requestId,
    depositAddress: parsed.depositAddress,
    fromChain: from.id,
    fromChainId: from.relay,
    fromToken: from.usdc,
    amountInRaw: req.amount,
    expectedOutRaw: parsed.expectedOutRaw,
    feeUsd: parsed.feeUsd,
    etaSec: parsed.etaSec,
    observedAt: deps.clock.now(),
  };
}

function normalizeStatus(raw: string): BridgeStatusResponse["status"] {
  const s = raw.toLowerCase();
  if (s === "waiting" || s === "created") return "waiting";
  if (s === "pending" || s === "delayed") return "pending";
  if (s === "submitted" || s === "sentunlock") return "submitted";
  if (s === "success" || s === "fulfilled" || s === "claimedunlock") return "success";
  if (s === "refund" || s === "refunded" || s === "ordercancelled") return "refunded";
  if (s === "failure" || s === "failed") return "failed";
  return "unknown";
}

/** Polls live cross-chain settlement status from Relay v3 or deBridge DLN. */
export async function fetchBridgeStatus(
  deps: Pick<BridgeExecDeps, "fetchFn" | "clock">,
  query: { readonly solver: BridgeStatusSolver; readonly requestId: string },
  signal: AbortSignal,
): Promise<BridgeStatusResponse> {
  if (!REQ_ID_RE.test(query.requestId)) {
    throw new ApiError("bad_request", "Invalid bridge requestId format");
  }
  const url =
    query.solver === "relay"
      ? `${RELAY_STATUS_V3_URL}?requestId=${encodeURIComponent(query.requestId)}`
      : `${DEBRIDGE_STATUS_BASE_URL}/${encodeURIComponent(query.requestId)}/status`;
  const res = await deps.fetchFn(url, { headers: { accept: "application/json" }, signal });
  const body = asObj(await res.json().catch(() => null));
  if (!res.ok && res.status !== 404) {
    throw new ApiError("upstream_unavailable", `Bridge status HTTP ${res.status}`);
  }
  const rawStatus =
    typeof body?.["status"] === "string"
      ? body["status"]
      : typeof body?.["orderStatus"] === "string"
        ? body["orderStatus"]
        : "unknown";
  const inTxs = Array.isArray(body?.["inTxHashes"]) ? body["inTxHashes"] : [];
  const txHashes = Array.isArray(body?.["txHashes"]) ? body["txHashes"] : [];
  return {
    solver: query.solver,
    requestId: query.requestId,
    status: normalizeStatus(rawStatus),
    inTxHash: typeof inTxs[0] === "string" ? inTxs[0] : null,
    outTxHash: typeof txHashes[0] === "string" ? txHashes[0] : null,
    revertReason: typeof body?.["revertReason"] === "string" ? body["revertReason"] : null,
    observedAt: deps.clock.now(),
  };
}
