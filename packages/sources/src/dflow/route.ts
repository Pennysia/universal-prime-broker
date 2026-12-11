/**
 * Route-plan and amount verification for DFlow `GET /quote` (dflow/NOTES.md):
 * - `providerMin` sits between `floorAfterSlippage(out, request.slippageBps)` and `out`;
 * - `routePlan` forms an acyclic connected flow from `request.sell` to `request.buy` (no
 *   self-loops, no legs producing `sell` or spending `buy`, no cycles, no disconnected legs);
 * - legs leaving `request.sell` spend `request.amount` (exact for a single sell leg, within
 *   ±`sellLegs` raw units for split routes);
 * - every intermediate mint produced is consumed by subsequent legs (exact for a single
 *   consuming leg, within ±`consumeLegs` raw units for splits);
 * - `out` does not exceed the sum of leg outputs arriving at `request.buy`.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { asAddress, asMint, asRecord } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";
import { DFLOW_PROGRAM } from "./program";

interface ParsedLeg {
  venue: string;
  marketKey: string;
  inMint: Mint;
  outMint: Mint;
  inAmount: Raw;
  outAmount: Raw;
}

export type DflowRouteCheck =
  | { ok: true; hops: RouteHop[]; routeHash: string }
  | { ok: false; reason: string };

function isDecimals(n: unknown): boolean {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 18;
}

function parseLegs(value: unknown): ParsedLeg[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const legs: ParsedLeg[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const venueRaw = step?.["venue"];
    const marketKey = step?.["marketKey"];
    const inMint = asMint(step?.["inputMint"]);
    const outMint = asMint(step?.["outputMint"]);
    const inAmount = rawOf(step?.["inAmount"]);
    const outAmount = rawOf(step?.["outAmount"]);
    const data = step?.["data"];
    if (typeof venueRaw !== "string" || venueRaw.trim() === "") return null;
    if (typeof marketKey !== "string" || marketKey.trim() === "" || marketKey.length > 64) {
      return null;
    }
    if (data !== undefined && (typeof data !== "string" || data.length === 0)) return null;
    if (inMint === null || outMint === null || inAmount === null || outAmount === null) return null;
    if (inAmount <= 0n || outAmount <= 0n) return null;
    if (!isDecimals(step?.["inputMintDecimals"]) || !isDecimals(step?.["outputMintDecimals"])) {
      return null;
    }
    const pool = asAddress(marketKey) ?? DFLOW_PROGRAM;
    legs.push({
      venue: venueLabel({ program: null, label: venueRaw, pool }),
      marketKey,
      inMint,
      outMint,
      inAmount,
      outAmount,
    });
  }
  return legs;
}

function canReach(edges: ReadonlyMap<Mint, Set<Mint>>, start: Mint, target: Mint): boolean {
  const stack: Mint[] = [start];
  const seen = new Set<Mint>();
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur === undefined || seen.has(cur)) continue;
    if (cur === target) return true;
    seen.add(cur);
    const next = edges.get(cur);
    if (next !== undefined) for (const m of next) stack.push(m);
  }
  return false;
}

function reachable(legs: readonly ParsedLeg[], seed: Mint, forward: boolean): Set<Mint> {
  const seen = new Set<Mint>([seed]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const leg of legs) {
      const from = forward ? leg.inMint : leg.outMint;
      const to = forward ? leg.outMint : leg.inMint;
      if (seen.has(from) && !seen.has(to)) {
        seen.add(to);
        grew = true;
      }
    }
  }
  return seen;
}

function withinTolerance(diff: bigint, legs: bigint): boolean {
  const bound = legs <= 1n ? 0n : legs;
  return diff >= -bound && diff <= bound;
}

/** Validates DFlow `routePlan` connectivity, amounts, and slippage floor. */
export function checkDflowRoute(
  routePlan: unknown,
  request: QuoteRequest,
  out: Raw,
  providerMin: Raw,
): DflowRouteCheck {
  if (providerMin > out) return { ok: false, reason: "min_above_out" };
  const floor = floorAfterSlippage(out, request.slippageBps);
  if (providerMin < floor) return { ok: false, reason: "min_below_floor" };

  const legs = parseLegs(routePlan);
  if (legs === null) return { ok: false, reason: "route_plan" };

  const edges = new Map<Mint, Set<Mint>>();
  const produced = new Map<Mint, bigint>();
  const consumed = new Map<Mint, bigint>();
  const consumeLegs = new Map<Mint, bigint>();
  const totalInByMint = new Map<Mint, bigint>();
  let sellSpent = 0n;
  let sellLegs = 0n;
  let buyOut = 0n;

  for (const leg of legs) {
    if (
      leg.inMint === leg.outMint ||
      leg.outMint === request.sell ||
      leg.inMint === request.buy ||
      canReach(edges, leg.outMint, leg.inMint)
    ) {
      return { ok: false, reason: "route_cycle" };
    }
    const next = edges.get(leg.inMint) ?? new Set<Mint>();
    next.add(leg.outMint);
    edges.set(leg.inMint, next);
    totalInByMint.set(leg.inMint, (totalInByMint.get(leg.inMint) ?? 0n) + leg.inAmount);

    if (leg.inMint === request.sell) {
      sellSpent += leg.inAmount;
      sellLegs += 1n;
    } else {
      consumed.set(leg.inMint, (consumed.get(leg.inMint) ?? 0n) + leg.inAmount);
      consumeLegs.set(leg.inMint, (consumeLegs.get(leg.inMint) ?? 0n) + 1n);
    }
    if (leg.outMint === request.buy) {
      buyOut += leg.outAmount;
    } else {
      produced.set(leg.outMint, (produced.get(leg.outMint) ?? 0n) + leg.outAmount);
    }
  }

  const forward = reachable(legs, request.sell, true);
  const backward = reachable(legs, request.buy, false);
  if (!forward.has(request.buy) || !backward.has(request.sell)) {
    return { ok: false, reason: "route_disconnected" };
  }
  for (const leg of legs) {
    if (!forward.has(leg.inMint) || !backward.has(leg.outMint)) {
      return { ok: false, reason: "route_disconnected" };
    }
  }
  if (sellLegs === 0n || !withinTolerance(sellSpent - request.amount, sellLegs)) {
    return { ok: false, reason: "route_amount" };
  }
  const intermediates = new Set<Mint>([...produced.keys(), ...consumed.keys()]);
  for (const mint of intermediates) {
    const made = produced.get(mint) ?? 0n;
    const used = consumed.get(mint) ?? 0n;
    const count = consumeLegs.get(mint) ?? 0n;
    if (count === 0n || made <= 0n || !withinTolerance(made - used, count)) {
      return { ok: false, reason: "route_unbalanced" };
    }
  }
  if (out > buyOut) return { ok: false, reason: "output_above_route" };

  const hops: RouteHop[] = legs.map((leg) => {
    const total = totalInByMint.get(leg.inMint) ?? leg.inAmount;
    const rounded = Number((leg.inAmount * 10_000n + total / 2n) / total);
    return {
      venue: leg.venue,
      inMint: leg.inMint,
      outMint: leg.outMint,
      shareBps: Math.min(10_000, Math.max(1, rounded)),
    };
  });
  const keys = legs.map(
    (leg, i) => `${leg.marketKey}:${leg.inMint}:${leg.outMint}:${hops[i]?.shareBps}`,
  );
  return {
    ok: true,
    hops,
    routeHash: routeHash("dflow", keys),
  };
}
