/**
 * Route-graph connectivity and acyclicity checks for OKX `dexRouterList` (okx/NOTES.md).
 * Every hop must lie on a directed, acyclic path from `sell` to `buy`: no missing start or
 * end, no disconnected hops, no dead-end branches, no self-loops and no cycles.
 */
import type { Mint } from "@upb/core/model/amount";
import type { RouteHop } from "@upb/core/model/offer";
import { MAX_ROUTE_HOPS } from "../route";

export type RouteGraphRefusal =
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
  // 0 = unvisited, 1 = visiting, 2 = done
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
export function checkOkxRouteGraph(
  hops: readonly RouteHop[],
  sell: Mint,
  buy: Mint,
): RouteGraphRefusal | null {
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

  if (hasCycle(forward)) return "route_cycle";
  return null;
}
