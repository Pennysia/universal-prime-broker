/**
 * Keyless account & open-positions parser/loader for Bulk.trade (`POST /api/v1/account`
 * with `{ type: "fullAccount", user: "<solanaPubkey>" }`). Fails closed on malformed payloads.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import type { FetchFn } from "@upb/core/model/runtime";
import { formatSignedE6, parseSignedE6, type VenueAccountResult } from "../account-parse";
import type { PerpsAccountPosition, PerpsVenueErrorReason } from "../types";
import { BULK_BASE_URL } from "./bulk";

const SYMBOL_RE = /^[A-Z0-9]{1,16}$/;

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function normSym(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw
    .trim()
    .toUpperCase()
    .replace(/-USD$/i, "")
    .replace(/-PERP$/i, "");
  return SYMBOL_RE.test(clean) ? clean : null;
}

function posDec(v: unknown, scale = 12): string | null {
  const raw =
    typeof v === "string" ? v.trim() : typeof v === "number" ? plainDecimalFromNumber(v) : null;
  if (raw === null) return null;
  const parsed = parseDecimal(raw, scale, "truncate");
  return parsed.ok && parsed.value > 0n ? toDecimalString(parsed.value, scale) : null;
}

function finiteNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Parses Bulk `POST /account` `{ type: "fullAccount", user }` keyless account snapshot. */
export function parseBulkAccount(
  json: unknown,
  markBySymbol: ReadonlyMap<string, string>,
): VenueAccountResult | null {
  if (!Array.isArray(json)) return null;
  const first = asObj(asObj(json[0])?.["fullAccount"]);
  if (first === null) return null;

  const margin = asObj(first["margin"]);
  const collateralE6 = parseSignedE6(margin?.["totalMargin"]) ?? 0n;
  const marginUpnlE6 = parseSignedE6(margin?.["unrealizedPnl"]);
  const rawPositions = Array.isArray(first["positions"]) ? first["positions"] : [];

  let sumUpnlE6 = 0n;
  const positions: PerpsAccountPosition[] = [];
  for (const row of rawPositions) {
    const p = asObj(row);
    const symbol = normSym(p?.["symbol"]);
    const sizeNum = finiteNum(p?.["size"]);
    const entryPriceUsd = posDec(p?.["price"]);
    if (symbol === null || sizeNum === null || sizeNum === 0 || entryPriceUsd === null) continue;

    const side = sizeNum > 0 ? "long" : "short";
    const sizeBase = posDec(Math.abs(sizeNum), 8);
    if (sizeBase === null) continue;
    const markPriceUsd = posDec(p?.["fairPrice"]) ?? markBySymbol.get(symbol) ?? null;
    const upnlE6 = parseSignedE6(p?.["unrealizedPnl"]);
    if (upnlE6 !== null) sumUpnlE6 += upnlE6;
    const fundingE6 = parseSignedE6(p?.["funding"]);
    const notionalE6 = parseSignedE6(p?.["notional"]);
    const lev = finiteNum(p?.["leverage"]);
    const colE6 =
      notionalE6 !== null && notionalE6 > 0n && lev !== null && lev > 0
        ? (notionalE6 * 1_000n) / BigInt(Math.max(1, Math.round(lev * 1_000)))
        : null;

    positions.push({
      venue: "bulk",
      symbol,
      side,
      sizeBase,
      entryPriceUsd,
      markPriceUsd,
      collateralUsd: colE6 !== null && colE6 > 0n ? formatSignedE6(colE6) : null,
      unrealizedPnlUsd: upnlE6 !== null ? formatSignedE6(upnlE6) : null,
      fundingUsd: fundingE6 !== null ? formatSignedE6(fundingE6) : null,
      liquidationPriceUsd: posDec(p?.["liquidationPrice"]),
      isolated: Boolean(p?.["iso"]),
    });
  }

  const unrealizedPnlE6 = marginUpnlE6 ?? sumUpnlE6;
  return {
    status: {
      venue: "bulk",
      ok: true,
      initialized: collateralE6 > 0n || positions.length > 0,
      collateralUsd: formatSignedE6(collateralE6),
      unrealizedPnlUsd: formatSignedE6(unrealizedPnlE6),
      positionCount: positions.length,
    },
    collateralE6,
    unrealizedPnlE6,
    positions,
  };
}

const bulkFailedAccount = (reason: PerpsVenueErrorReason): VenueAccountResult => ({
  status: { venue: "bulk", ok: false, reason },
  collateralE6: 0n,
  unrealizedPnlE6: 0n,
  positions: [],
});

/** Keyless `POST /account` loader for Bulk.trade Solana wallet collateral & open positions. */
export async function loadBulkAccount(params: {
  readonly fetchFn: FetchFn;
  readonly wallet: string;
  readonly signal: AbortSignal;
  readonly markBySymbol: ReadonlyMap<string, string>;
  readonly baseUrl?: string;
}): Promise<VenueAccountResult> {
  const base = (params.baseUrl ?? BULK_BASE_URL).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await params.fetchFn(`${base}/account`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ type: "fullAccount", user: params.wallet }),
      signal: params.signal,
    });
  } catch {
    return bulkFailedAccount("unreachable");
  }
  if (res.status === 429) return bulkFailedAccount("rate_limited");
  if (res.status === 404) {
    return {
      status: {
        venue: "bulk",
        ok: true,
        initialized: false,
        collateralUsd: "0",
        unrealizedPnlUsd: "0",
        positionCount: 0,
      },
      collateralE6: 0n,
      unrealizedPnlE6: 0n,
      positions: [],
    };
  }
  if (!res.ok) return bulkFailedAccount("unreachable");
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return bulkFailedAccount("bad_response");
  }
  return parseBulkAccount(json, params.markBySymbol) ?? bulkFailedAccount("bad_response");
}
