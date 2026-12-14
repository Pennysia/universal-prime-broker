/**
 * 1inch Fusion Solana program constants, SwapProgramRule allowlist, and fail-closed
 * `/build?serialize=false` instruction extraction (oneinch/NOTES.md, verified 2026-12-11).
 */
import { address } from "@solana/kit";
import { MAX_PROTOCOL_FEE_BPS } from "@upb/core/fees";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  WSOL_MINT,
} from "@upb/solana/constants";
import type { AccountRole, Address, Ix, SwapProgramRule } from "@upb/solana/types";
import { associatedTokenAddress, type TakerAccounts, tokenProgramOf } from "../accounts";
import type { ProviderFailure } from "../http-source";
import { asAddress, asRecord, hexBytes, onlyTakerSigns, startsWith } from "../instruction";
import type { PaceLimits } from "../pace";
import {
  decodeBase58,
  decodeFusionOrder,
  deriveFusionEscrow,
  FUSION_LIMITS,
  FUSION_PROGRAM,
  type FusionOrder,
  fusionOrderHash,
} from "./order";

export {
  decodeBase58,
  decodeFusionOrder,
  deriveFusionEscrow,
  FUSION_LIMITS,
  FUSION_PROGRAM,
  type FusionOrder,
  fusionOrderHash,
};

export const ONEINCH_BASE_URL = "https://api.1inch.com/fusion";
export const ONEINCH_QUOTE_PATH = "/quoter/v1.0/501/quote";
export const ONEINCH_BUILD_PATH = "/quoter/v1.0/501/build";
export const ONEINCH_NATIVE_SOL = "SoNative11111111111111111111111111111111111";

/** sha256("global:create")[0..8] from the 1inch Solana Fusion Anchor IDL. */
export const FUSION_CREATE = hexBytes("181ec828051c0777");

export const ONEINCH_IDL_SOURCE =
  "1inch Solana Fusion Anchor IDL (https://github.com/1inch/solana-fusion-protocol) for HNarfxC3kYMMhFkxUFeYb8wHVdPzY5t9pupqW5fL2meM (create = sha256('global:create')[0..8]), verified 2026-12-11";

export const ONEINCH_RULES: readonly SwapProgramRule[] = Object.freeze([
  {
    program: FUSION_PROGRAM,
    label: "1inch Fusion",
    settlement: "escrow",
    discriminators: [{ bytes: FUSION_CREATE, name: "create", source: ONEINCH_IDL_SOURCE }],
  },
]);

/** Dev plan allows 60 req/min; pace at 1 req/s, 10 s default back-off on 429. */
export const ONEINCH_PACE: Readonly<PaceLimits> = { intervalMs: 1_000, backOffMs: 10_000 };

function parseBase58Ix(value: unknown): Ix | null {
  const ix = asRecord(value);
  if (ix === null) return null;
  const programAddress = asAddress(ix["programId"]);
  const data = decodeBase58(ix["data"]);
  const metas = ix["accounts"];
  if (programAddress === null || data === null || !Array.isArray(metas) || metas.length > 32) {
    return null;
  }
  const accounts: Ix["accounts"] = [];
  for (const item of metas) {
    const meta = asRecord(item);
    const pubkey = asAddress(meta?.["pubkey"]);
    const isSigner = meta?.["isSigner"];
    const isWritable = meta?.["isWritable"];
    if (pubkey === null || typeof isSigner !== "boolean" || typeof isWritable !== "boolean") {
      return null;
    }
    const role: AccountRole = isSigner ? (isWritable ? "ws" : "rs") : isWritable ? "w" : "r";
    accounts.push({ address: pubkey, role });
  }
  return { programAddress, accounts, data };
}

export interface OneinchBuildExpect {
  request: QuoteRequest;
  accounts: TakerAccounts;
  minOut: Raw;
  nowSec: number;
}

export type OneinchExtract =
  | {
      ok: true;
      swap: Ix;
      order: FusionOrder;
      orderHash: Uint8Array;
      orderHashBase58: string;
      escrow: Address;
      escrowAta: Address;
    }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): OneinchExtract => ({ ok: false, status: "invalid_response", reason });

function checkTerms(order: FusionOrder, expect: OneinchBuildExpect): string | null {
  if (
    order.minDstAmount === 0n ||
    order.minDstAmount > order.estimatedDstAmount ||
    order.minDstAmount < expect.minOut
  ) {
    return "fusion_floor";
  }
  if (
    order.auctionStart > expect.nowSec + FUSION_LIMITS.maxStartDelaySec ||
    order.auctionStart < expect.nowSec - FUSION_LIMITS.maxStartAgeSec ||
    order.auctionDuration < FUSION_LIMITS.minAuctionSec ||
    order.expirationTime <= expect.nowSec ||
    order.expirationTime > expect.nowSec + FUSION_LIMITS.maxLifetimeSec ||
    order.maxCancellationPremium > FUSION_LIMITS.maxCancellationPremium ||
    order.cancellationAuctionDuration > FUSION_LIMITS.maxCancellationAuctionSec
  ) {
    return "fusion_terms";
  }
  return null;
}

/** Isolates the single Fusion `create` instruction from `/build?serialize=false`, failing closed. */
export async function extractOneinchCreate(
  json: unknown,
  expect: OneinchBuildExpect,
): Promise<OneinchExtract> {
  const body = asRecord(json);
  const tx = asRecord(body?.["transaction"]);
  const list = tx?.["instructions"];
  if (
    body === null ||
    !Array.isArray(list) ||
    list.length === 0 ||
    list.length > FUSION_LIMITS.maxInstructions
  ) {
    return bad("missing_instructions");
  }
  let createIx: Ix | null = null;
  const ataIxs: Ix[] = [];
  for (const rawIx of list) {
    const ix = parseBase58Ix(rawIx);
    if (ix === null) return bad("malformed_instruction");
    if (!onlyTakerSigns(ix, expect.accounts.taker)) return bad("foreign_signer");
    if (ix.programAddress === COMPUTE_BUDGET_PROGRAM) continue;
    if (ix.programAddress === ATA_PROGRAM) {
      ataIxs.push(ix);
      continue;
    }
    if (ix.programAddress === FUSION_PROGRAM) {
      if (createIx !== null) return bad("second_fusion_ix");
      createIx = ix;
      continue;
    }
    return bad("unexpected_instruction");
  }
  if (createIx === null) return bad("missing_fusion_ix");
  if (!startsWith(createIx.data, FUSION_CREATE)) return bad("swap_discriminator");
  const orderBytes = createIx.data.subarray(8);
  const order = decodeFusionOrder(orderBytes);
  if (order === null) return bad("malformed_order");
  if (createIx.accounts.length !== 12) return bad("accounts_length");

  const at = (i: number) => createIx.accounts[i];
  const protoAcc = at(10)?.address;
  for (const ix of ataIxs) {
    const createOk = ix.data.length === 0 || (ix.data.length === 1 && (ix.data[0] ?? 2) <= 1);
    const forTaker = ix.accounts[2]?.address === expect.accounts.taker;
    const forProto =
      order.protocolFee > 0 &&
      ix.data.length === 1 &&
      ix.data[0] === 1 &&
      ix.accounts[1]?.address === protoAcc &&
      ix.accounts[3]?.address === (expect.request.buy as string);
    if (
      !createOk ||
      ix.accounts[0]?.address !== expect.accounts.taker ||
      (!forTaker && !forProto)
    ) {
      return bad("unexpected_instruction");
    }
  }
  const sellProg = tokenProgramOf(expect.request.sell);
  if (sellProg === null) return { ok: false, status: "unavailable", reason: "unreviewed_mint" };
  if (
    at(0)?.address !== SYSTEM_PROGRAM ||
    at(3)?.address !== sellProg ||
    at(9)?.address !== ATA_PROGRAM
  ) {
    return bad("fusion_programs");
  }
  if (at(5)?.address !== expect.accounts.taker || at(5)?.role !== "ws") return bad("fusion_maker");
  if (at(8)?.address !== expect.accounts.taker) return bad("fusion_receiver");
  if (
    at(2)?.address !== (expect.request.sell as string) ||
    at(7)?.address !== (expect.request.buy as string)
  ) {
    return bad("fusion_mints");
  }
  if (order.srcAmount !== expect.request.amount) return bad("fusion_amount");
  if (order.srcAssetIsNative || order.dstAssetIsNative !== (expect.request.buy === WSOL_MINT)) {
    return bad("fusion_native_flag");
  }
  if (at(6)?.address !== expect.accounts.source || at(6)?.role !== "w") {
    return bad("fusion_source");
  }
  if (
    order.protocolFee > MAX_PROTOCOL_FEE_BPS * 10 ||
    order.integratorFee !== 0 ||
    order.surplusPercentage !== 0
  ) {
    return bad("platform_fee");
  }
  const integAcc = at(11)?.address;
  if (integAcc !== FUSION_PROGRAM) return bad("platform_fee_account");
  if (order.protocolFee === 0 && protoAcc !== FUSION_PROGRAM) return bad("platform_fee_account");
  if (order.protocolFee > 0 && (protoAcc === undefined || protoAcc === FUSION_PROGRAM)) {
    return bad("platform_fee_account");
  }

  const expectedHash = fusionOrderHash(
    orderBytes,
    order.protocolFee > 0 && protoAcc !== undefined ? protoAcc : null,
    null,
    address(expect.request.sell),
    address(expect.request.buy),
    expect.accounts.taker,
  );
  const orderHashRaw = body["orderHash"];
  const bodyHash = decodeBase58(orderHashRaw, 32);
  if (
    typeof orderHashRaw !== "string" ||
    bodyHash === null ||
    bodyHash.length !== 32 ||
    !bodyHash.every((b, i) => b === expectedHash[i])
  ) {
    return bad("order_hash_mismatch");
  }
  const escrow = await deriveFusionEscrow(expect.accounts.taker, expectedHash);
  const escrowAta = await associatedTokenAddress(escrow, expect.request.sell, sellProg);
  if (at(1)?.address !== escrow || at(4)?.address !== escrowAta) return bad("escrow_mismatch");

  const termsErr = checkTerms(order, expect);
  if (termsErr !== null) return bad(termsErr);
  return {
    ok: true,
    swap: createIx,
    order,
    orderHash: expectedHash,
    orderHashBase58: orderHashRaw,
    escrow,
    escrowAta,
  };
}
