/**
 * Route-plan and amount verification for 0x (zerox/NOTES.md). 0x does not echo request mints,
 * input amount or slippage at the top level of its response, so we check them against
 * `route_plan` and `min_amount_out`:
 * - `min_amount_out` is no looser than `floorAfterSlippage(out, request.slippageBps)`;
 * - legs never substitute 0x's native-SOL sentinel (`So111...111`);
 * - the route is a DAG starting at `request.sell` and ending at `request.buy`: no self-loops, no
 *   legs producing `request.sell` or spending `request.buy`, no intermediate mint cycles, and
 *   every intermediate mint produced is consumed by subsequent legs within ±1 raw unit per leg;
 * - legs leaving `request.sell` spend `request.amount` within ±1 raw unit per leg (split-route
 *   rounding; on-chain spend is bounded exactly by our Lighthouse input guard);
 * - `amount_out` does not exceed the sum of leg outputs arriving at `request.buy`.
 */
import { floorAfterSlippage } from "@upb/core/bps";
import type { Mint, Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { asAddress, asMint, asRecord } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_ROUTE_HOPS, rawOf, routeHash } from "../route";
import { ZEROX_NATIVE_SOL } from "./program";

const PPB_MAX = 1_000_000_000;

interface ParsedLeg {
  venue: string;
  inMint: Mint;
  outMint: Mint;
  key: string;
  amountIn: Raw;
  amountOut: Raw;
}

export type ZeroxRouteCheck =
  | { ok: true; hops: RouteHop[]; routeHash: string }
  | { ok: false; reason: string };

function parseLegs(
  value: unknown,
): { ok: true; legs: ParsedLeg[] } | { ok: false; reason: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) {
    return { ok: false, reason: "route_plan" };
  }
  const legs: ParsedLeg[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const pool = asAddress(step?.["dex_address"]);
    const program = asAddress(step?.["dex_program_id"]);
    const rawIn = step?.["token_in"];
    const rawOut = step?.["token_out"];
    if (rawIn === ZEROX_NATIVE_SOL || rawOut === ZEROX_NATIVE_SOL) {
      return { ok: false, reason: "native_sol_mint" };
    }
    const inMint = asMint(rawIn);
    const outMint = asMint(rawOut);
    const amountIn = rawOf(step?.["amount_in"]);
    const amountOut = rawOf(step?.["amount_out"]);
    const label = step?.["dex_label"];
    const ppb = step?.["ppb"];
    if (
      pool === null ||
      program === null ||
      inMint === null ||
      outMint === null ||
      amountIn === null ||
      amountOut === null ||
      amountIn === 0n ||
      amountOut === 0n ||
      typeof label !== "string" ||
      typeof ppb !== "number" ||
      !Number.isInteger(ppb) ||
      ppb < 1 ||
      ppb > PPB_MAX
    ) {
      return { ok: false, reason: "route_plan" };
    }
    const venue = venueLabel({ program, label, pool });
    legs.push({
      venue,
      inMint,
      outMint,
      key: `${pool}:${inMint}:${outMint}:${ppb}`,
      amountIn,
      amountOut,
    });
  }
  return { ok: true, legs };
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

export function checkZeroxRoute(
  routePlan: unknown,
  request: QuoteRequest,
  out: Raw,
  providerMin: Raw,
): ZeroxRouteCheck {
  const floor = floorAfterSlippage(out, request.slippageBps);
  if (providerMin < floor) return { ok: false, reason: "min_below_floor" };

  const parsed = parseLegs(routePlan);
  if (!parsed.ok) return parsed;
  const { legs } = parsed;

  const first = legs[0];
  const last = legs[legs.length - 1];
  if (first === undefined || first.inMint !== request.sell) {
    return { ok: false, reason: "route_sell_mint" };
  }
  if (last === undefined || last.outMint !== request.buy) {
    return { ok: false, reason: "route_buy_mint" };
  }

  const edges = new Map<Mint, Set<Mint>>();
  const balance = new Map<Mint, bigint>();
  const consumeLegs = new Map<Mint, bigint>();
  const totalInByMint = new Map<Mint, bigint>();
  let spent = 0n;
  let firstLegs = 0n;
  let routedOut = 0n;
  for (const leg of legs) {
    if (
      leg.inMint === leg.outMint ||
      leg.outMint === request.sell ||
      leg.inMint === request.buy ||
      canReach(edges, leg.outMint, leg.inMint)
    ) {
      return { ok: false, reason: "route_cycle" };
    }
    const outgoing = edges.get(leg.inMint) ?? new Set<Mint>();
    outgoing.add(leg.outMint);
    edges.set(leg.inMint, outgoing);
    totalInByMint.set(leg.inMint, (totalInByMint.get(leg.inMint) ?? 0n) + leg.amountIn);

    if (leg.inMint === request.sell) {
      spent += leg.amountIn;
      firstLegs += 1n;
    } else {
      const avail = balance.get(leg.inMint);
      if (avail === undefined || avail <= 0n) {
        return { ok: false, reason: "route_disconnected" };
      }
      const nextCount = (consumeLegs.get(leg.inMint) ?? 0n) + 1n;
      const nextAvail = avail - leg.amountIn;
      if (nextAvail < -nextCount) return { ok: false, reason: "route_disconnected" };
      balance.set(leg.inMint, nextAvail);
      consumeLegs.set(leg.inMint, nextCount);
    }

    if (leg.outMint === request.buy) {
      routedOut += leg.amountOut;
    } else {
      balance.set(leg.outMint, (balance.get(leg.outMint) ?? 0n) + leg.amountOut);
    }
  }

  for (const [intermediate, remaining] of balance) {
    const outCount = consumeLegs.get(intermediate) ?? 0n;
    if (outCount === 0n || remaining > outCount || -remaining > outCount) {
      return { ok: false, reason: "route_unconsumed" };
    }
  }

  const diff = spent - request.amount;
  if (firstLegs === 0n || diff > firstLegs || -diff > firstLegs) {
    return { ok: false, reason: "amount_mismatch" };
  }
  if (out > routedOut) {
    return { ok: false, reason: "output_above_route" };
  }

  const hops: RouteHop[] = legs.map((leg) => {
    const total = totalInByMint.get(leg.inMint) ?? leg.amountIn;
    const rounded = Number((leg.amountIn * 10_000n + total / 2n) / total);
    return {
      venue: leg.venue,
      inMint: leg.inMint,
      outMint: leg.outMint,
      shareBps: Math.min(10_000, Math.max(1, rounded)),
    };
  });

  return {
    ok: true,
    hops,
    routeHash: routeHash(
      "zerox",
      legs.map((l) => l.key),
    ),
  };
}
