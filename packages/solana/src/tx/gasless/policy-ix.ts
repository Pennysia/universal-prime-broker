/**
 * Per-instruction static checks for Kora-sponsored (gasless) Solana v0 transactions.
 */
import type { Address } from "@solana/kit";
import {
  SPL_ACCOUNT_RENT,
  SYSTEM_PROGRAM,
  TOKEN_2022_ACCOUNT_RENT,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "../../constants";
import { isTokenProgram } from "../ata";
import { ATA_CREATE_IDEMPOTENT } from "../builders";
import type { GaslessPolicyReason, GaslessPolicyResult } from "./types";
import { type ResolvedKey, u64le } from "./wire";

const TOKEN_TAG = {
  transfer: 3,
  approve: 4,
  setAuthority: 6,
  closeAccount: 9,
  transferChecked: 12,
  approveChecked: 13,
} as const;

const fail = (reason: GaslessPolicyReason, detail: string): GaslessPolicyResult => ({
  ok: false,
  reason,
  detail,
});

export function checkTokenIx(
  program: Address,
  accs: readonly ResolvedKey[],
  data: Uint8Array,
  wallet: Address,
  canonicalAta: Address,
  repaymentMintAddr: Address,
): { ok: true; repayment: bigint | null } | { ok: false; result: GaslessPolicyResult } {
  const tag = data[0];
  if (tag === TOKEN_TAG.approve || tag === TOKEN_TAG.approveChecked) {
    return {
      ok: false,
      result: fail("unauthorized_delegate", "Standing token approvals are prohibited"),
    };
  }
  if (tag === TOKEN_TAG.setAuthority) {
    return {
      ok: false,
      result: fail("unauthorized_authority_change", "Token SetAuthority is prohibited"),
    };
  }
  if (tag === TOKEN_TAG.closeAccount) {
    const dest = accs[1];
    const owner = accs[2];
    const valid =
      accs.length >= 3 &&
      dest?.static === true &&
      dest.address === wallet &&
      owner?.static === true &&
      owner.address === wallet;
    return valid
      ? { ok: true, repayment: null }
      : {
          ok: false,
          result: fail("unauthorized_close_authority", "CloseAccount destination must be wallet"),
        };
  }
  if (tag === TOKEN_TAG.transfer || tag === TOKEN_TAG.transferChecked) {
    const checked = tag === TOKEN_TAG.transferChecked;
    if (data.length < (checked ? 10 : 9) || accs.length < (checked ? 4 : 3)) {
      return { ok: false, result: fail("malformed_transaction", "Malformed token transfer") };
    }
    const dest = checked ? accs[2] : accs[1];
    const auth = checked ? accs[3] : accs[2];
    const mintKey = checked ? accs[1] : undefined;
    if (program !== TOKEN_PROGRAM || dest?.static !== true || dest.address !== canonicalAta) {
      return {
        ok: false,
        result: fail("wrong_repayment_destination", "Repayment must pay feePaymentOwner USDC ATA"),
      };
    }
    if (checked && (mintKey?.static !== true || mintKey.address !== repaymentMintAddr)) {
      return {
        ok: false,
        result: fail("wrong_repayment_destination", "Mint must match repayment mint"),
      };
    }
    if (auth?.static !== true || !auth.signer || auth.address !== wallet) {
      return {
        ok: false,
        result: fail("unexpected_signers", "Repayment authority must be user wallet"),
      };
    }
    return { ok: true, repayment: u64le(data, 1) };
  }
  return { ok: true, repayment: null };
}

export function checkAtaRentIx(
  accs: readonly ResolvedKey[],
  data: Uint8Array,
  feePayer: Address,
  wallet: Address,
): { ok: true; rent: bigint } | { ok: false; result: GaslessPolicyResult } {
  if (data.length !== 1 || data[0] !== ATA_CREATE_IDEMPOTENT || accs.length !== 6) {
    return {
      ok: false,
      result: fail("unauthorized_fee_payer_rent", "Only CreateIdempotent ATA may use fee payer"),
    };
  }
  const [payer, , owner, , sys, tokProg] = accs;
  const otherTouches = accs.slice(1).some((a) => a.address === feePayer);
  if (
    payer?.address !== feePayer ||
    otherTouches ||
    owner?.address !== wallet ||
    sys?.address !== SYSTEM_PROGRAM ||
    tokProg === undefined ||
    !isTokenProgram(tokProg.address)
  ) {
    return {
      ok: false,
      result: fail("unauthorized_fee_payer_rent", "Invalid fee-payer ATA creation accounts"),
    };
  }
  return {
    ok: true,
    rent: tokProg.address === TOKEN_2022_PROGRAM ? TOKEN_2022_ACCOUNT_RENT : SPL_ACCOUNT_RENT,
  };
}
