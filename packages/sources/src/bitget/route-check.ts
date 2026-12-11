/**
 * Route, mint, ATA, amount and slippage-floor checks for Bitget Wallet responses
 * (bitget/NOTES.md). Because simple-mode `/swap` omits top-level mint/amount echoes,
 * we verify mints, token programs, taker ATAs, exact input amount, quoted output and
 * slippage/minimum directly from the swap instruction's accounts and data bytes, and
 * validate any optional `routePath` DAG from `sell` to `buy`.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { QuoteRequest } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import { type TakerAccounts, tokenProgramOf } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import { asMint, asRecord, readU16, readU64, sameKey } from "../instruction";
import { MAX_ROUTE_HOPS, rawOf } from "../route";
import { BGW_DATA, type BitgetSwapSpec, JUP_ROUTE_DATA, JUP_SHARED_DATA } from "./program";

export type RouteCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: ProviderFailure; readonly reason: string };

const ok: RouteCheckResult = { ok: true };
const invalid = (reason: string): RouteCheckResult => ({
  ok: false,
  status: "invalid_response",
  reason,
});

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

/** Validates an optional Bitget `routePath` array as a DAG connecting `sell` to `buy`. */
export function checkBitgetRoutePath(value: unknown, sell: Mint, buy: Mint): string | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0) return "route_empty";
  if (value.length > MAX_ROUTE_HOPS) return "route_too_long";

  const forward = new Map<Mint, Mint[]>();
  const reverse = new Map<Mint, Mint[]>();
  const add = (map: Map<Mint, Mint[]>, from: Mint, to: Mint) => {
    const list = map.get(from);
    if (list === undefined) map.set(from, [to]);
    else list.push(to);
  };

  const edges: Array<{ from: Mint; to: Mint }> = [];
  for (const item of value) {
    const hop = asRecord(item);
    const from = asMint(hop?.["from_contract"] ?? hop?.["fromContract"]);
    const to = asMint(hop?.["to_contract"] ?? hop?.["toContract"]);
    if (from === null || to === null) return "route_mints";
    if (from === to) return "route_self_loop";
    if (to === sell) return "route_loops_to_sell";
    if (from === buy) return "route_leaves_buy";
    add(forward, from, to);
    add(reverse, to, from);
    edges.push({ from, to });
  }

  if (!forward.has(sell)) return "route_missing_start";
  if (!reverse.has(buy)) return "route_missing_end";
  const fromSell = reachable(sell, forward);
  const toBuy = reachable(buy, reverse);
  for (const edge of edges) {
    if (!fromSell.has(edge.from)) return "route_disconnected";
    if (!toBuy.has(edge.to)) return "route_dead_end";
  }
  return hasCycle(forward) ? "route_cycle" : null;
}

/** Refuses any top-level echoed mint or input amount that disagrees with `request`. */
export function checkOptionalBodyEcho(
  data: Record<string, unknown>,
  request: QuoteRequest,
): string | null {
  const fromContract = data["fromContract"];
  if (fromContract !== undefined && fromContract !== null && fromContract !== request.sell) {
    return "mint_mismatch";
  }
  const toContract = data["toContract"];
  if (toContract !== undefined && toContract !== null && toContract !== request.buy) {
    return "mint_mismatch";
  }
  const fromAmount = data["fromAmount"];
  if (fromAmount !== undefined && fromAmount !== null) {
    if (rawOf(fromAmount) !== request.amount) return "amount_mismatch";
  }
  return null;
}

/** Validates `/quote` body echoes, output floor, and optional `routePath`. */
export function checkBitgetQuoteRoute(
  data: Record<string, unknown>,
  request: QuoteRequest,
  out: Raw,
): RouteCheckResult {
  const bodyErr = checkOptionalBodyEcho(data, request);
  if (bodyErr !== null) return invalid(bodyErr);
  const echo = checkEcho(request, {
    inMint: request.sell,
    outMint: request.buy,
    amountIn: request.amount,
    out,
    providerMin: floorAfterSlippage(out, request.slippageBps),
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const pathErr = checkBitgetRoutePath(data["routePath"], request.sell, request.buy);
  return pathErr === null ? ok : invalid(pathErr);
}

/**
 * Validates `/swap` route, mints, token programs, taker ATAs, input amount, quoted output,
 * minimum-out floor (`providerMin >= floorAfterSlippage(out, slippageBps)`), and optional
 * `routePath` directly against the swap instruction.
 */
export function checkBitgetSwapRoute(
  data: Record<string, unknown>,
  swap: Ix,
  spec: BitgetSwapSpec,
  request: QuoteRequest,
  accounts: TakerAccounts,
  out: Raw,
  providerMin: Raw,
): RouteCheckResult {
  const bodyErr = checkOptionalBodyEcho(data, request);
  if (bodyErr !== null) return invalid(bodyErr);

  const echo = checkEcho(request, {
    inMint: swap.accounts[spec.sourceMintIndex]?.address,
    outMint: swap.accounts[spec.destinationMintIndex]?.address,
    amountIn: readU64(swap.data, spec.inAmountOffset),
    out,
    providerMin,
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };

  const sellProgram = tokenProgramOf(request.sell);
  const buyProgram = tokenProgramOf(request.buy);
  if (sellProgram === null || buyProgram === null) return invalid("unreviewed_mint");
  if (!sameKey(swap.accounts[spec.sourceTokenProgramIndex]?.address, sellProgram)) {
    return invalid("swap_token_program");
  }
  if (!sameKey(swap.accounts[spec.destinationTokenProgramIndex]?.address, buyProgram)) {
    return invalid("swap_token_program");
  }

  const source = swap.accounts[spec.sourceAccountIndex];
  if (source?.address !== accounts.source || source.role !== "w") return invalid("swap_source");
  const destination = swap.accounts[spec.destinationAccountIndex];
  if (destination?.address !== accounts.destination || destination.role !== "w") {
    return invalid("swap_destination");
  }
  if (spec.optionalDestinationAccountIndex !== null) {
    const optDest = swap.accounts[spec.optionalDestinationAccountIndex];
    if (
      optDest !== undefined &&
      optDest.address !== spec.program &&
      (optDest.address !== accounts.destination || optDest.role !== "w")
    ) {
      return invalid("swap_destination");
    }
  }

  if (readU64(swap.data, spec.quotedOutOffset) !== out) return invalid("swap_out");
  if (spec.kind === "jup_shared_v2" || spec.kind === "jup_route_v2") {
    const slipOff =
      spec.kind === "jup_shared_v2" ? JUP_SHARED_DATA.slippageBps : JUP_ROUTE_DATA.slippageBps;
    if (readU16(swap.data, slipOff) !== request.slippageBps) return invalid("swap_slippage");
  } else if (readU64(swap.data, BGW_DATA.minOut) !== providerMin) {
    return invalid("swap_min_out");
  }

  const pathErr = checkBitgetRoutePath(data["routePath"], request.sell, request.buy);
  return pathErr === null ? ok : invalid(pathErr);
}
