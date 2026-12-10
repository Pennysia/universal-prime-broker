/**
 * Jupiter `GET /swap/v2/build` → a route and one swap instruction (design 3.4, 3.5). We quote
 * from the endpoint we execute, so the same parser serves the quote and the build. Setup,
 * cleanup, compute-budget and other instructions are discarded: the composer writes its own.
 * The swap must be route_v2 on Jupiter's program (a shared-accounts route is `no_route`), signed
 * by the taker alone, spending from the taker's input account and delivering to the output
 * account we passed as `destinationTokenAccount`; its data must carry our amount, our slippage
 * and no platform fee.
 */
import type { Address } from "@solana/kit";
import type { Raw } from "@upb/core/model/amount";
import type { QuoteRequest, RouteHop } from "@upb/core/model/offer";
import type { Ix } from "@upb/solana/types";
import type { TakerAccounts } from "../accounts";
import { checkEcho, echoStatus } from "../echo";
import type { ProviderFailure } from "../http-source";
import {
  asAddress,
  asMint,
  asRecord,
  onlyTakerSigns,
  parseIx,
  readU16,
  readU64,
  sameKey,
  startsWith,
} from "../instruction";
import { venueLabel } from "../labels";
import {
  finiteOrNull,
  MAX_LOOKUP_TABLES,
  MAX_ROUTE_HOPS,
  rawOf,
  routeHash,
  shareBps,
} from "../route";
import {
  JUPITER_PROGRAM,
  ROUTE_V2,
  ROUTE_V2_ACCOUNTS,
  ROUTE_V2_DATA,
  SHARED_ACCOUNTS_ROUTE_V2,
} from "./program";

export interface JupiterBuild {
  out: Raw;
  providerMin: Raw;
  route: RouteHop[];
  /** Jupiter's own figure in percent (it sends a fraction). Shown, never used. */
  providerImpactPct: number | null;
  routeHash: string;
  swap: Ix;
  lookupTables: Address[];
}

export type JupiterParse =
  | { ok: true; build: JupiterBuild }
  | { ok: false; status: ProviderFailure; reason: string };

const bad = (reason: string): JupiterParse => ({ ok: false, status: "invalid_response", reason });

function parseHops(value: unknown): { hops: RouteHop[]; keys: string[] } | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ROUTE_HOPS) return null;
  const hops: RouteHop[] = [];
  const keys: string[] = [];
  for (const item of value) {
    const step = asRecord(item);
    const info = asRecord(step?.["swapInfo"]);
    const ammKey = asAddress(info?.["ammKey"]);
    const inMint = asMint(info?.["inputMint"]);
    const outMint = asMint(info?.["outputMint"]);
    const label = info?.["label"];
    const bps = shareBps(step?.["bps"]) ?? shareBps(Number(step?.["percent"]) * 100);
    if (ammKey === null || inMint === null || outMint === null || bps === null) return null;
    if (typeof label !== "string") return null;
    const venue = venueLabel({ program: null, label, pool: ammKey });
    hops.push({ venue, inMint, outMint, shareBps: bps });
    keys.push(`${ammKey}:${inMint}:${outMint}:${bps}`);
  }
  return { hops, keys };
}

function parseTables(value: unknown): Address[] | null {
  if (value === null || value === undefined) return [];
  const record = asRecord(value);
  if (record === null) return null;
  const tables = Object.keys(record);
  if (tables.length > MAX_LOOKUP_TABLES) return null;
  const out: Address[] = [];
  for (const key of tables) {
    const table = asAddress(key);
    if (table === null) return null;
    out.push(table);
  }
  return out;
}

/** Checks route_v2's accounts and data against the request and the taker's accounts. */
function checkSwap(
  swap: Ix,
  request: QuoteRequest,
  accounts: TakerAccounts,
  out: Raw,
): string | null {
  if (swap.programAddress !== JUPITER_PROGRAM) return "swap_program";
  if (!startsWith(swap.data, ROUTE_V2) || swap.data.length < ROUTE_V2_DATA.minLength) {
    return "swap_instruction";
  }
  const at = (i: number) => swap.accounts[i];
  const signer = at(ROUTE_V2_ACCOUNTS.userTransferAuthority);
  if (signer?.address !== accounts.taker || !signer.role.endsWith("s")) return "swap_signer";
  if (!onlyTakerSigns(swap, accounts.taker)) return "swap_signer";
  const source = at(ROUTE_V2_ACCOUNTS.userSourceTokenAccount);
  if (source?.address !== accounts.source || source.role !== "w") return "swap_source";
  for (const i of [
    ROUTE_V2_ACCOUNTS.userDestinationTokenAccount,
    ROUTE_V2_ACCOUNTS.destinationTokenAccount,
  ]) {
    const destination = at(i);
    if (destination?.address !== accounts.destination || destination.role !== "w") {
      return "swap_destination";
    }
  }
  if (!sameKey(at(ROUTE_V2_ACCOUNTS.sourceMint)?.address, request.sell)) return "swap_mints";
  if (!sameKey(at(ROUTE_V2_ACCOUNTS.destinationMint)?.address, request.buy)) return "swap_mints";
  if (readU64(swap.data, ROUTE_V2_DATA.inAmount) !== request.amount) return "swap_amount";
  if (readU64(swap.data, ROUTE_V2_DATA.quotedOutAmount) !== out) return "swap_out";
  if (readU16(swap.data, ROUTE_V2_DATA.slippageBps) !== request.slippageBps) return "swap_slippage";
  return null;
}

export function parseJupiterBuild(
  json: unknown,
  request: QuoteRequest,
  accounts: TakerAccounts,
): JupiterParse {
  const body = asRecord(json);
  if (body === null) return bad("not_an_object");
  const out = rawOf(body["outAmount"]);
  const providerMin = rawOf(body["otherAmountThreshold"]);
  if (out === null || providerMin === null) return bad("amounts");
  if (body["swapMode"] !== "ExactIn") return bad("swap_mode");
  const swap = parseIx(body["swapInstruction"]);
  if (swap === null) return bad("swap_instruction");
  // A well-formed route we do not take (its data has another layout, so it is refused before
  // the echo reads route_v2's fee fields): no route, not a malformed answer.
  if (swap.programAddress === JUPITER_PROGRAM && startsWith(swap.data, SHARED_ACCOUNTS_ROUTE_V2)) {
    return { ok: false, status: "no_route", reason: "shared_accounts_route" };
  }
  const echo = checkEcho(request, {
    inMint: body["inputMint"],
    outMint: body["outputMint"],
    amountIn: body["inAmount"],
    out,
    providerMin,
    slippageBps: body["slippageBps"],
    platformFeeBps: [
      readU16(swap.data, ROUTE_V2_DATA.platformFeeBps),
      readU16(swap.data, ROUTE_V2_DATA.positiveSlippageBps),
    ],
  });
  if (!echo.ok) return { ok: false, status: echoStatus(echo.reason), reason: echo.reason };
  const hops = parseHops(body["routePlan"]);
  if (hops === null) return bad("route_plan");
  const refused = checkSwap(swap, request, accounts, out);
  if (refused !== null) return bad(refused);
  if (body["tipInstruction"] !== null && body["tipInstruction"] !== undefined) return bad("tip");
  if (body["transactionVersion"] !== 0) return bad("transaction_version");
  const lookupTables = parseTables(body["addressesByLookupTableAddress"]);
  if (lookupTables === null) return bad("lookup_tables");
  const impact = finiteOrNull(body["priceImpactPct"]);
  return {
    ok: true,
    build: {
      out,
      providerMin,
      route: hops.hops,
      providerImpactPct: impact === null ? null : impact * 100,
      routeHash: routeHash("jupiter", hops.keys),
      swap,
      lookupTables,
    },
  };
}
