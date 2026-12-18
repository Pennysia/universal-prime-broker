/** Request query and body validation schemas for the account service routes. */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { decodeBase64, MAX_TRANSACTION_BYTES } from "@upb/core/contract/transaction";
import {
  isAddress,
  mint,
  raw,
  U64_MAX,
  type UnixMs,
  unixMs,
  type Wallet,
  wallet,
} from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import { PROVIDER_ORDER, type ProviderId } from "@upb/core/model/offer";
import type { Schema } from "../../http/types";
import type { WithdrawBuildInput, WithdrawSubmitInput } from "./withdraw";

const POSITIVE_U64_TEXT = /^[1-9]\d{0,19}$/;
const TICKET_ID_TEXT = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_ORDERS_PAGE = 100;
export const DEFAULT_ORDERS_PAGE = 25;

export function parseWalletParam(param: string | undefined): Wallet | null {
  if (param === undefined || !isAddress(param)) return null;
  return wallet(param);
}

export function isOnCurveWallet(value: string): boolean {
  if (!isAddress(value)) return false;
  const bytes = base58Decode(value);
  return bytes !== null && bytes.length === 32 && isOnCurve(bytes);
}

export const ORDERS_QUERY_SCHEMA: Schema<{
  limit: number;
  offset: number;
  format: "json" | "csv" | "koinly";
}> = {
  parse(input) {
    const q = (input ?? {}) as Record<string, string | undefined>;
    let limit = DEFAULT_ORDERS_PAGE;
    let offset = 0;
    let format: "json" | "csv" | "koinly" = "json";
    if (q["limit"] !== undefined) {
      if (!/^\d+$/.test(q["limit"])) return { ok: false, issues: ["limit must be an integer"] };
      limit = Number(q["limit"]);
      if (limit < 1 || limit > MAX_ORDERS_PAGE) {
        return { ok: false, issues: [`limit must be 1..${MAX_ORDERS_PAGE}`] };
      }
    }
    if (q["offset"] !== undefined) {
      if (!/^\d+$/.test(q["offset"])) return { ok: false, issues: ["offset must be an integer"] };
      offset = Number(q["offset"]);
      if (!Number.isSafeInteger(offset)) return { ok: false, issues: ["offset out of range"] };
    }
    if (q["format"] !== undefined) {
      if (q["format"] !== "json" && q["format"] !== "csv" && q["format"] !== "koinly") {
        return { ok: false, issues: ["format must be json, csv, or koinly"] };
      }
      format = q["format"];
    }
    return { ok: true, value: { limit, offset, format } };
  },
};

export const DELIVERY_QUERY_SCHEMA: Schema<{ provider?: ProviderId; sinceMs?: UnixMs }> = {
  parse(input) {
    const q = (input ?? {}) as Record<string, string | undefined>;
    const out: { provider?: ProviderId; sinceMs?: UnixMs } = {};
    if (q["provider"] !== undefined) {
      if (!PROVIDER_ORDER.includes(q["provider"] as ProviderId)) {
        return { ok: false, issues: ["unknown provider"] };
      }
      out.provider = q["provider"] as ProviderId;
    }
    if (q["sinceMs"] !== undefined) {
      if (!/^\d+$/.test(q["sinceMs"])) return { ok: false, issues: ["sinceMs must be integer ms"] };
      const n = Number(q["sinceMs"]);
      if (!Number.isSafeInteger(n) || n < 0) return { ok: false, issues: ["invalid sinceMs"] };
      out.sinceMs = unixMs(n);
    }
    return { ok: true, value: out };
  },
};

export const WITHDRAW_BUILD_SCHEMA: Schema<WithdrawBuildInput> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be an object"] };
    }
    const b = input as Record<string, unknown>;
    if (typeof b["wallet"] !== "string" || !isOnCurveWallet(b["wallet"])) {
      return { ok: false, issues: ["wallet must be a valid on-curve Solana address"] };
    }
    if (typeof b["recipient"] !== "string" || !isOnCurveWallet(b["recipient"])) {
      return { ok: false, issues: ["recipient must be a valid on-curve Solana address"] };
    }
    if (b["wallet"] === b["recipient"]) {
      return { ok: false, issues: ["recipient must differ from wallet"] };
    }
    if (typeof b["mint"] !== "string" || !isAddress(b["mint"])) {
      return { ok: false, issues: ["mint must be a valid Solana address"] };
    }
    if (typeof b["amount"] !== "string" || !POSITIVE_U64_TEXT.test(b["amount"])) {
      return { ok: false, issues: ["amount must be a positive canonical u64 string"] };
    }
    const parsedAmount = BigInt(b["amount"]);
    if (parsedAmount <= 0n || parsedAmount > U64_MAX) {
      return { ok: false, issues: ["amount out of u64 range"] };
    }
    if (b["allowDrainToZero"] !== undefined && typeof b["allowDrainToZero"] !== "boolean") {
      return { ok: false, issues: ["allowDrainToZero must be boolean"] };
    }
    return {
      ok: true,
      value: {
        wallet: wallet(b["wallet"]),
        recipient: wallet(b["recipient"]),
        mint: mint(b["mint"]),
        amount: raw(parsedAmount),
        ...(typeof b["allowDrainToZero"] === "boolean"
          ? { allowDrainToZero: b["allowDrainToZero"] }
          : {}),
      },
    };
  },
};

export interface ReclaimBuildBody {
  readonly wallet: string;
  readonly atas: string[];
}

export interface ReclaimSubmitBody {
  readonly ticketId: string;
  readonly signedTransaction: string;
}

export const RECLAIM_BUILD_SCHEMA: Schema<ReclaimBuildBody> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    const w = obj["wallet"];
    const atas = obj["atas"];
    if (typeof w !== "string" || !isAddress(w)) return { ok: false, issues: ["invalid wallet"] };
    if (!Array.isArray(atas) || atas.length < 1 || atas.length > 16) {
      return { ok: false, issues: ["atas must have 1..16 items"] };
    }
    const clean: string[] = [];
    for (const a of atas) {
      if (typeof a !== "string" || !isAddress(a)) return { ok: false, issues: ["invalid ata"] };
      clean.push(a);
    }
    return { ok: true, value: { wallet: w, atas: clean } };
  },
};

export const RECLAIM_SUBMIT_SCHEMA: Schema<ReclaimSubmitBody> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be an object"] };
    }
    const obj = input as Record<string, unknown>;
    const ticketId = obj["ticketId"];
    const signedTransaction = obj["signedTransaction"];
    if (typeof ticketId !== "string" || ticketId.length < 8 || ticketId.length > 128) {
      return { ok: false, issues: ["invalid ticketId"] };
    }
    if (
      typeof signedTransaction !== "string" ||
      signedTransaction.length < 64 ||
      signedTransaction.length > 8_192
    ) {
      return { ok: false, issues: ["invalid signedTransaction"] };
    }
    return { ok: true, value: { ticketId, signedTransaction } };
  },
};

export const WITHDRAW_SUBMIT_SCHEMA: Schema<WithdrawSubmitInput> = {
  parse(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      return { ok: false, issues: ["body must be an object"] };
    }
    const b = input as Record<string, unknown>;
    if (typeof b["ticketId"] !== "string" || !TICKET_ID_TEXT.test(b["ticketId"])) {
      return { ok: false, issues: ["invalid ticketId"] };
    }
    if (typeof b["signedTransaction"] !== "string") {
      return { ok: false, issues: ["signedTransaction must be a base64 string"] };
    }
    const decoded = decodeBase64(b["signedTransaction"]);
    if (decoded === null || decoded.length === 0 || decoded.length > MAX_TRANSACTION_BYTES) {
      return { ok: false, issues: ["signedTransaction must be valid base64 within packet limit"] };
    }
    return {
      ok: true,
      value: { ticketId: b["ticketId"], signedTransaction: b["signedTransaction"] },
    };
  },
};
