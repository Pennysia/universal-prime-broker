/**
 * Route-graph, amount, and SwapWithPositiveSlippageV4 instruction verification for Binance
 * Wallet Web3 Trading API (binance/NOTES.md).
 * - `checkBinanceRouteGraph`: every hop lies on a directed, acyclic path from `sell` to `buy`.
 * - `checkBinanceSwapInstruction`: checks the 0x11 instruction's accounts (taker signer, taker
 *   source/destination ATAs, mints, token programs, inner program, System program) and data
 *   (`inAmount === request.amount`, `expectOut >= out`, exact embedded CPI byte length).
 * - `checkBinanceBuildPinning`: refuses vendor switches or output downgrades between the fresh
 *   `/quote` and `/swap-instruction` (because 0x11 sweeps positive slippage above `expectOut`).
 */
import type { Mint, Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import {
  ATA_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@upb/solana/constants";
import type { Ix } from "@upb/solana/types";
import { type TakerAccounts, tokenProgramOf } from "../accounts";
import { onlyTakerSigns, readU16, readU64, sameKey, startsWith } from "../instruction";
import { MAX_ROUTE_HOPS } from "../route";
import {
  BINANCE_ROUTER_PROGRAM,
  BINANCE_SWAP_ACCOUNTS,
  BINANCE_SWAP_DATA,
  SWAP_WITH_POSITIVE_SLIPPAGE_V4,
} from "./program";

export type BinanceRouteRefusal =
  | "route_empty"
  | "route_too_long"
  | "route_self_loop"
  | "route_missing_start"
  | "route_missing_end"
  | "route_loops_to_sell"
  | "route_leaves_buy"
  | "route_disconnected"
  | "route_dead_end"
  | "route_cycle";

export type BinanceSwapRefusal =
  | "swap_program"
  | "swap_instruction"
  | "swap_inner_program"
  | "swap_signer"
  | "swap_source"
  | "swap_destination"
  | "swap_mints"
  | "swap_token_programs"
  | "swap_collection_accounts"
  | "swap_system_program"
  | "swap_amount"
  | "swap_fee"
  | "swap_expect_out"
  | "swap_cpi_length";

export type BinancePinRefusal = "vendor_changed" | "out_downgraded";

const NON_VENDOR_PROGRAMS = new Set<string>([
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  ATA_PROGRAM,
]);

function reachable(start: Mint, adj: ReadonlyMap<Mint, readonly Mint[]>): Set<Mint> {
  const seen = new Set<Mint>([start]);
  const stack: Mint[] = [start];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    for (const next of adj.get(node) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        stack.push(next);
      }
    }
  }
  return seen;
}

function hasCycle(adj: ReadonlyMap<Mint, readonly Mint[]>): boolean {
  const state = new Map<Mint, number>();
  const dfs = (node: Mint): boolean => {
    state.set(node, 1);
    for (const next of adj.get(node) ?? []) {
      const s = state.get(next) ?? 0;
      if (s === 1 || (s === 0 && dfs(next))) return true;
    }
    state.set(node, 2);
    return false;
  };
  for (const node of adj.keys()) {
    if ((state.get(node) ?? 0) === 0 && dfs(node)) return true;
  }
  return false;
}

/** Validates that `hops` forms a non-empty DAG connecting `sell` to `buy`. Null when valid. */
export function checkBinanceRouteGraph(
  hops: readonly RouteHop[],
  sell: Mint,
  buy: Mint,
): BinanceRouteRefusal | null {
  if (hops.length === 0) return "route_empty";
  if (hops.length > MAX_ROUTE_HOPS) return "route_too_long";

  const forward = new Map<Mint, Mint[]>();
  const reverse = new Map<Mint, Mint[]>();
  const add = (map: Map<Mint, Mint[]>, from: Mint, to: Mint) => {
    const list = map.get(from);
    if (list === undefined) map.set(from, [to]);
    else list.push(to);
  };

  for (const hop of hops) {
    if (hop.inMint === hop.outMint) return "route_self_loop";
    if (hop.outMint === sell) return "route_loops_to_sell";
    if (hop.inMint === buy) return "route_leaves_buy";
    add(forward, hop.inMint, hop.outMint);
    add(reverse, hop.outMint, hop.inMint);
  }

  if (!forward.has(sell)) return "route_missing_start";
  if (!reverse.has(buy)) return "route_missing_end";

  const fromSell = reachable(sell, forward);
  const toBuy = reachable(buy, reverse);
  for (const hop of hops) {
    if (!fromSell.has(hop.inMint)) return "route_disconnected";
    if (!toBuy.has(hop.outMint)) return "route_dead_end";
  }

  return hasCycle(forward) ? "route_cycle" : null;
}

function readU32(data: Uint8Array, at: number): number | null {
  if (at < 0 || at + 4 > data.length) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(at, true);
}

/** Verifies `SwapWithPositiveSlippageV4` (0x11) accounts and binary arguments. Null when valid. */
export function checkBinanceSwapInstruction(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  out: Raw,
): BinanceSwapRefusal | null {
  if (swap.programAddress !== BINANCE_ROUTER_PROGRAM) return "swap_program";
  if (
    !startsWith(swap.data, SWAP_WITH_POSITIVE_SLIPPAGE_V4) ||
    swap.data.length < BINANCE_SWAP_DATA.minLength ||
    swap.accounts.length < BINANCE_SWAP_ACCOUNTS.minLength
  ) {
    return "swap_instruction";
  }
  const at = (i: number) => swap.accounts[i];
  const inner = at(BINANCE_SWAP_ACCOUNTS.innerProgram);
  if (
    inner === undefined ||
    inner.role.endsWith("s") ||
    inner.address === accounts.taker ||
    NON_VENDOR_PROGRAMS.has(inner.address)
  ) {
    return "swap_inner_program";
  }
  const signer = at(BINANCE_SWAP_ACCOUNTS.taker);
  if (signer?.address !== accounts.taker || !signer.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const src = at(BINANCE_SWAP_ACCOUNTS.sourceTokenAccount);
  if (src?.address !== accounts.source || src.role !== "w") return "swap_source";
  const dst = at(BINANCE_SWAP_ACCOUNTS.destinationTokenAccount);
  if (dst?.address !== accounts.destination || dst.role !== "w") return "swap_destination";
  if (
    !sameKey(at(BINANCE_SWAP_ACCOUNTS.sourceMint)?.address, request.sell) ||
    !sameKey(at(BINANCE_SWAP_ACCOUNTS.destinationMint)?.address, request.buy)
  ) {
    return "swap_mints";
  }
  const sellProgram = tokenProgramOf(request.sell);
  const buyProgram = tokenProgramOf(request.buy);
  if (
    sellProgram === null ||
    buyProgram === null ||
    at(BINANCE_SWAP_ACCOUNTS.sourceTokenProgram)?.address !== sellProgram ||
    at(BINANCE_SWAP_ACCOUNTS.destinationTokenProgram)?.address !== buyProgram
  ) {
    return "swap_token_programs";
  }
  const colA = at(BINANCE_SWAP_ACCOUNTS.collectionAccountA);
  const colB = at(BINANCE_SWAP_ACCOUNTS.collectionAccountB);
  if (colA === undefined || colB === undefined || !sameKey(colA.address, colB.address)) {
    return "swap_collection_accounts";
  }
  if (at(BINANCE_SWAP_ACCOUNTS.systemProgram)?.address !== SYSTEM_PROGRAM) {
    return "swap_system_program";
  }
  if (readU64(swap.data, BINANCE_SWAP_DATA.inAmount) !== request.amount) return "swap_amount";
  if (
    readU32(swap.data, BINANCE_SWAP_DATA.feeFieldA) !== 0 ||
    readU16(swap.data, BINANCE_SWAP_DATA.feeFieldB) !== 0
  ) {
    return "swap_fee";
  }
  const expectOut = readU64(swap.data, BINANCE_SWAP_DATA.expectOut);
  if (expectOut === null || expectOut < out) return "swap_expect_out";
  const cpiLen = readU32(swap.data, BINANCE_SWAP_DATA.cpiDataLen);
  if (cpiLen === null || cpiLen === 0 || BINANCE_SWAP_DATA.cpiData + cpiLen !== swap.data.length) {
    return "swap_cpi_length";
  }
  return null;
}

/** Ensures `/swap-instruction` preserves the fresh `/quote`'s vendor and output ceiling. */
export function checkBinanceBuildPinning(
  quoted: { vendorName: string; out: Raw },
  built: { vendorName: string; out: Raw },
): BinancePinRefusal | null {
  if (built.vendorName !== quoted.vendorName) return "vendor_changed";
  if (built.out < quoted.out) return "out_downgraded";
  return null;
}
