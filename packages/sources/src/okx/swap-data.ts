/**
 * On-chain instruction verification for OKX DEX Router (`proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u`)
 * swap instructions (okx/NOTES.md): verifies accounts 0..4 (taker signer, source/destination ATAs,
 * mints), leading SwapArgs (`amount_in`, `expect_amount_out`, `slippage`, non-empty `routes`),
 * zero commission/platform/charge fee rates, and zero fee recipients.
 */
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { onlyTakerSigns, readU16, readU64, sameKey } from "../instruction";
import { OKX_ROUTER_PROGRAM, OKX_SWAP_ACCOUNTS, OKX_SWAP_DATA, type OkxSwapSpec } from "./program";

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

function zeroBytes(data: Uint8Array, start: number, count: number): boolean {
  if (start < 0 || start + count > data.length) return false;
  for (let i = start; i < start + count; i++) {
    if (data[i] !== 0) return false;
  }
  return true;
}

/** Verifies zero integrator/platform fee accounts and zero fee rates in the swap instruction. */
export function checkOkxSwapFees(swap: Ix, spec: OkxSwapSpec): string | null {
  for (const idx of spec.feeAccountIndices) {
    if (swap.accounts[idx]?.address !== OKX_ROUTER_PROGRAM) return "fee_recipient";
  }
  const len = swap.data.length;
  switch (spec.feeKind) {
    case "none":
      return null;
    case "tob": {
      // Trailing: commission_info u32 (4) + platform_fee_rate u16 (2) + trim_rate u8 (1).
      if (len < OKX_SWAP_DATA.minLength + 7) return "swap_instruction";
      return readU32(swap.data, len - 7) === 0 && readU16(swap.data, len - 3) === 0
        ? null
        : "platform_fee";
    }
    case "tob_enhanced": {
      // Trailing: commission_info u32 + platform_fee_rate u16 + trim_rate u8 + charge_rate u16.
      if (len < OKX_SWAP_DATA.minLength + 9) return "swap_instruction";
      const ok =
        readU32(swap.data, len - 9) === 0 &&
        readU16(swap.data, len - 5) === 0 &&
        readU16(swap.data, len - 2) === 0;
      return ok ? null : "platform_fee";
    }
    case "tob_v2": {
      // Trailing: total_commission_info u32 + parent_commission_rate u32 + platform_fee_rate u16 + trim_rate u8.
      if (len < OKX_SWAP_DATA.minLength + 11) return "swap_instruction";
      const ok =
        readU32(swap.data, len - 11) === 0 &&
        readU32(swap.data, len - 7) === 0 &&
        readU16(swap.data, len - 3) === 0;
      return ok ? null : "platform_fee";
    }
    case "tob_v3": {
      // Trailing: MultiCommissionConfig { flags u8, rates Vec<u32> } + Option<TrimConfig { trim_rate u16, charge_rate u16 }>.
      if (len >= OKX_SWAP_DATA.minLength + 6 && swap.data[len - 1] === 0) {
        return zeroBytes(swap.data, len - 6, 5) ? null : "platform_fee";
      }
      if (len >= OKX_SWAP_DATA.minLength + 10 && swap.data[len - 5] === 1) {
        return zeroBytes(swap.data, len - 10, 5) && readU16(swap.data, len - 2) === 0
          ? null
          : "platform_fee";
      }
      return "platform_fee";
    }
  }
}

/** Checks an allowlisted OKX swap instruction's accounts, SwapArgs header and fees. */
export function checkOkxSwapInstruction(
  swap: Ix,
  spec: OkxSwapSpec,
  request: QuoteRequest,
  accounts: TakerAccounts,
  out: Raw,
): string | null {
  if (swap.accounts.length < spec.minAccounts || swap.data.length < OKX_SWAP_DATA.minLength) {
    return "swap_instruction";
  }
  const at = (i: number) => swap.accounts[i];
  const payer = at(OKX_SWAP_ACCOUNTS.payer);
  if (payer?.address !== accounts.taker || !payer.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const src = at(OKX_SWAP_ACCOUNTS.sourceTokenAccount);
  if (src?.address !== accounts.source || src.role !== "w") return "swap_source";
  const dst = at(OKX_SWAP_ACCOUNTS.destinationTokenAccount);
  if (dst?.address !== accounts.destination || dst.role !== "w") return "swap_destination";
  if (!sameKey(at(OKX_SWAP_ACCOUNTS.sourceMint)?.address, request.sell)) return "swap_mints";
  if (!sameKey(at(OKX_SWAP_ACCOUNTS.destinationMint)?.address, request.buy)) return "swap_mints";
  if (readU64(swap.data, OKX_SWAP_DATA.amountIn) !== request.amount) return "swap_amount";
  if (readU64(swap.data, OKX_SWAP_DATA.expectAmountOut) !== out) return "swap_out";
  if (readU16(swap.data, OKX_SWAP_DATA.slippageBps) !== request.slippageBps) return "swap_slippage";
  const routesLen = readU32(swap.data, OKX_SWAP_DATA.routesLen);
  if (routesLen === null || routesLen < 1) return "swap_routes";
  return checkOkxSwapFees(swap, spec);
}
