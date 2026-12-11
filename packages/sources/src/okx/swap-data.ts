/**
 * On-chain instruction verification for OKX DEX Router (`proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u`)
 * swap instructions (okx/NOTES.md): verifies accounts 0..4 (taker signer, source/destination ATAs,
 * mints), strict forward Borsh decoding of `SwapArgs` (`amount_in`, `expect_amount_out`, `slippage`,
 * `routes`), exact length consumption (no trailing padding), zero commission/platform/charge fee
 * rates, and zero fee recipients.
 */
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { onlyTakerSigns, readU16, readU64, sameKey } from "../instruction";
import { OKX_ROUTER_PROGRAM, OKX_SWAP_ACCOUNTS, OKX_SWAP_DATA, type OkxSwapSpec } from "./program";
import { decodeOkxSwapArgsEnd } from "./swap-args";

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

/**
 * Verifies zero integrator/platform/charge fee accounts and zero fee rates at the exact Borsh
 * offset `argsEnd` immediately following `SwapArgs`, refusing any unconsumed trailing bytes.
 */
export function checkOkxSwapFees(swap: Ix, spec: OkxSwapSpec, argsEnd: number): string | null {
  for (const idx of spec.feeAccountIndices) {
    if (swap.accounts[idx]?.address !== OKX_ROUTER_PROGRAM) return "fee_recipient";
  }
  const data = swap.data;
  const len = data.length;
  switch (spec.feeKind) {
    case "none":
      return argsEnd === len ? null : "swap_instruction";
    case "tob": {
      // Exact layout after SwapArgs: commission_info u32 (4) + platform_fee_rate u16 (2) + trim_rate u8 (1).
      if (len < argsEnd + 7) return "swap_instruction";
      if (readU32(data, argsEnd) !== 0 || readU16(data, argsEnd + 4) !== 0) return "platform_fee";
      return len === argsEnd + 7 ? null : "swap_instruction";
    }
    case "tob_enhanced": {
      // Exact layout after SwapArgs: commission_info u32 + platform_fee_rate u16 + trim_rate u8 + charge_rate u16.
      if (len < argsEnd + 9) return "swap_instruction";
      const ok =
        readU32(data, argsEnd) === 0 &&
        readU16(data, argsEnd + 4) === 0 &&
        readU16(data, argsEnd + 7) === 0;
      if (!ok) return "platform_fee";
      return len === argsEnd + 9 ? null : "swap_instruction";
    }
    case "tob_v3": {
      // Exact layout after SwapArgs: MultiCommissionConfig { flags u8, rates Vec<u32> }
      // + Option<TrimConfig { trim_rate u16, charge_rate u16 }>.
      if (len < argsEnd + 6) return "swap_instruction";
      const flags = data[argsEnd];
      const ratesLen = readU32(data, argsEnd + 1);
      if (flags !== 0 || ratesLen !== 0) return "platform_fee";
      const trimTag = data[argsEnd + 5];
      if (trimTag === 0) return len === argsEnd + 6 ? null : "swap_instruction";
      if (trimTag === 1) {
        if (len < argsEnd + 10) return "swap_instruction";
        if (readU16(data, argsEnd + 8) !== 0) return "platform_fee";
        return len === argsEnd + 10 ? null : "swap_instruction";
      }
      return "swap_instruction";
    }
  }
}

/** Checks an allowlisted OKX swap instruction's accounts, SwapArgs header/routes and fees. */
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
  const argsEnd = decodeOkxSwapArgsEnd(swap.data);
  if (argsEnd === null) return "swap_instruction";
  return checkOkxSwapFees(swap, spec, argsEnd);
}
