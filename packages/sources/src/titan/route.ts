/**
 * Titan route graph and amount checks (titan/NOTES.md): verifies that `steps` forms a
 * connected flow from `request.sell` to `request.buy` with no disconnected or stray hops,
 * no cycles through the sell/buy mints, sell-leg `inAmount` summing to `request.amount`,
 * sell-leg `allocPpb` summing to 100% (within 1 ppb per split leg), and buy-leg outputs
 * supporting the quoted `outAmount`.
 */
import type { Mint, Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import { asAddress, asMint, asRecord } from "../instruction";
import { venueLabel } from "../labels";
import { MAX_ROUTE_HOPS, routeHash } from "../route";
import { readRaw } from "./parse";

const PPB_TOTAL = 1_000_000_000;

interface ParsedStep {
  hop: RouteHop;
  key: string;
  inMint: Mint;
  outMint: Mint;
  inAmount: Raw;
  outAmount: Raw;
  allocPpb: number;
}

export type TitanRouteResult =
  | { ok: true; hops: RouteHop[]; routeHash: string }
  | { ok: false; reason: string };

function decodeSteps(value: unknown): ParsedStep[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const out: ParsedStep[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const ammKey = asAddress(step?.["ammKey"]);
    const inMint = asMint(step?.["inputMint"]);
    const outMint = asMint(step?.["outputMint"]);
    const label = step?.["label"];
    const alloc = step?.["allocPpb"];
    const inAmt = readRaw(step?.["inAmount"]);
    const outAmt = readRaw(step?.["outAmount"]);
    if (ammKey === null || inMint === null || outMint === null || typeof label !== "string") {
      return null;
    }
    if (!inAmt.ok || !outAmt.ok || inAmt.value <= 0n || outAmt.value <= 0n) return null;
    if (typeof alloc !== "number" || !Number.isInteger(alloc) || alloc < 1 || alloc > PPB_TOTAL) {
      return null;
    }
    const shareBps = Math.min(10_000, Math.max(1, Math.round(alloc / 100_000)));
    const venue = venueLabel({ program: null, label, pool: ammKey });
    out.push({
      hop: { venue, inMint, outMint, shareBps },
      key: `${ammKey}:${inMint}:${outMint}:${alloc}`,
      inMint,
      outMint,
      inAmount: inAmt.value,
      outAmount: outAmt.value,
      allocPpb: alloc,
    });
  }
  return out;
}

function reachable(steps: readonly ParsedStep[], seed: Mint, forward: boolean): Set<Mint> {
  const seen = new Set<Mint>([seed]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of steps) {
      const from = forward ? s.inMint : s.outMint;
      const to = forward ? s.outMint : s.inMint;
      if (seen.has(from) && !seen.has(to)) {
        seen.add(to);
        grew = true;
      }
    }
  }
  return seen;
}

/** Validates Titan `steps` against the requested pair, input amount and quoted output. */
export function parseTitanRoute(
  value: unknown,
  request: QuoteRequest,
  quotedOut: Raw,
): TitanRouteResult {
  const steps = decodeSteps(value);
  if (steps === null) return { ok: false, reason: "route_plan" };

  for (const s of steps) {
    if (s.inMint === s.outMint) return { ok: false, reason: "route_mints" };
    if (s.outMint === request.sell || s.inMint === request.buy) {
      return { ok: false, reason: "route_cycle" };
    }
  }

  const forward = reachable(steps, request.sell, true);
  const backward = reachable(steps, request.buy, false);
  if (!forward.has(request.buy) || !backward.has(request.sell)) {
    return { ok: false, reason: "route_mints" };
  }
  for (const s of steps) {
    if (!forward.has(s.inMint) || !backward.has(s.outMint)) {
      return { ok: false, reason: "route_mints" };
    }
  }

  let sellInSum = 0n;
  let sellAllocSum = 0;
  let sellCount = 0;
  let buyOutSum = 0n;
  let buyCount = 0;
  for (const s of steps) {
    if (s.inMint === request.sell) {
      sellInSum += s.inAmount;
      sellAllocSum += s.allocPpb;
      sellCount += 1;
    }
    if (s.outMint === request.buy) {
      buyOutSum += s.outAmount;
      buyCount += 1;
    }
  }
  // Split legs floor integer amounts per leg by at most 1 base unit each; single-leg must match exact.
  const sellDust = sellCount > 1 ? BigInt(sellCount) : 0n;
  if (sellInSum > request.amount || request.amount - sellInSum > sellDust) {
    return { ok: false, reason: "route_amount" };
  }
  if (sellAllocSum > PPB_TOTAL || sellAllocSum < PPB_TOTAL - sellCount) {
    return { ok: false, reason: "route_alloc" };
  }
  const buyDust = buyCount > 1 ? BigInt(buyCount) : 0n;
  if (buyOutSum + buyDust < quotedOut) return { ok: false, reason: "route_out_amount" };

  return {
    ok: true,
    hops: steps.map((s) => s.hop),
    routeHash: routeHash(
      "titan",
      steps.map((s) => s.key),
    ),
  };
}
