/**
 * Strict payload parsers for Pacifica (`/account` + `/positions`) and Phoenix Perps
 * (`/v1/trader/state/{wallet}`) public account reads. Never synthesizes positions or PnL.
 */
import { parseDecimal, plainDecimalFromNumber, toDecimalString } from "@upb/core/decimal";
import {
  decodeJupiterPositionAccount,
  type JupiterPositionSlot,
} from "@upb/solana/perps/jupiter-position";
import type { AccountInfo } from "@upb/solana/types";
import type { PerpsAccountPosition, PerpsVenueAccountStatus } from "./types";

const USD_SCALE = 6;

const asObj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function parseSignedE6(raw: unknown): bigint | null {
  const text =
    typeof raw === "string"
      ? raw.trim()
      : typeof raw === "number"
        ? plainDecimalFromNumber(raw)
        : null;
  if (text === null || text === "") return null;
  const neg = text.startsWith("-");
  const parsed = parseDecimal(neg ? text.slice(1) : text, USD_SCALE, "truncate");
  if (!parsed.ok) return null;
  return neg ? -parsed.value : parsed.value;
}

export function formatSignedE6(val: bigint): string {
  return val < 0n ? `-${toDecimalString(-val, USD_SCALE)}` : toDecimalString(val, USD_SCALE);
}

function parsePositiveDec(raw: unknown, decimals = 12): string | null {
  const text =
    typeof raw === "string"
      ? raw.trim()
      : typeof raw === "number"
        ? plainDecimalFromNumber(raw)
        : null;
  if (text === null) return null;
  const parsed = parseDecimal(text, decimals, "truncate");
  return parsed.ok && parsed.value > 0n ? toDecimalString(parsed.value, decimals) : null;
}

function computeUpnlE6(
  side: "long" | "short",
  sizeText: string,
  entryText: string,
  markText: string,
): bigint | null {
  const s = parseDecimal(sizeText, 8, "truncate");
  const e = parseDecimal(entryText, 8, "truncate");
  const m = parseDecimal(markText, 8, "truncate");
  if (!s.ok || !e.ok || !m.ok) return null;
  const delta = side === "long" ? m.value - e.value : e.value - m.value;
  return (s.value * delta) / 10n ** 10n;
}

export interface VenueAccountResult {
  status: PerpsVenueAccountStatus;
  collateralE6: bigint;
  unrealizedPnlE6: bigint;
  positions: PerpsAccountPosition[];
}

export function parsePacificaAccount(
  accJson: unknown,
  posJson: unknown,
  markBySymbol: ReadonlyMap<string, string>,
): VenueAccountResult | null {
  const accData = asObj(asObj(accJson)?.["data"]);
  const posList = asObj(posJson)?.["data"];
  if (accData === null || !Array.isArray(posList)) return null;

  const collateralE6 =
    parseSignedE6(accData["balance"]) ?? parseSignedE6(accData["account_equity"]) ?? 0n;
  let totalUpnlE6 = 0n;
  const positions: PerpsAccountPosition[] = [];

  for (const row of posList) {
    const p = asObj(row);
    const rawSym = typeof p?.["symbol"] === "string" ? p["symbol"].trim().toUpperCase() : "";
    const sideRaw = p?.["side"];
    const side = sideRaw === "bid" ? "long" : sideRaw === "ask" ? "short" : null;
    const sizeBase = parsePositiveDec(p?.["amount"]);
    const entryPriceUsd = parsePositiveDec(p?.["entry_price"]);
    if (!rawSym || side === null || sizeBase === null || entryPriceUsd === null) continue;
    const markPriceUsd = markBySymbol.get(rawSym) ?? null;
    const upnlE6 =
      markPriceUsd !== null ? computeUpnlE6(side, sizeBase, entryPriceUsd, markPriceUsd) : null;
    if (upnlE6 !== null) totalUpnlE6 += upnlE6;
    const marginE6 = parseSignedE6(p?.["margin"]);
    const fundingE6 = parseSignedE6(p?.["funding"]);
    positions.push({
      venue: "pacifica",
      symbol: rawSym,
      side,
      sizeBase,
      entryPriceUsd,
      markPriceUsd,
      collateralUsd: marginE6 !== null && marginE6 > 0n ? formatSignedE6(marginE6) : null,
      unrealizedPnlUsd: upnlE6 !== null ? formatSignedE6(upnlE6) : null,
      fundingUsd: fundingE6 !== null ? formatSignedE6(fundingE6) : null,
      liquidationPriceUsd: parsePositiveDec(p?.["liquidation_price"]),
      isolated: Boolean(p?.["isolated"]),
    });
  }

  return {
    status: {
      venue: "pacifica",
      ok: true,
      initialized: true,
      collateralUsd: formatSignedE6(collateralE6),
      unrealizedPnlUsd: formatSignedE6(totalUpnlE6),
      positionCount: positions.length,
    },
    collateralE6,
    unrealizedPnlE6: totalUpnlE6,
    positions,
  };
}

export function parsePhoenixAccount(json: unknown): VenueAccountResult | null {
  const subs = asObj(asObj(json)?.["snapshot"])?.["subaccounts"];
  if (!Array.isArray(subs)) return null;

  let collateralE6 = 0n;
  let unrealizedPnlE6 = 0n;
  const positions: PerpsAccountPosition[] = [];

  for (const rawSub of subs) {
    const sub = asObj(rawSub);
    const margin = asObj(sub?.["margin"]);
    const idx = typeof sub?.["subaccountIndex"] === "number" ? sub["subaccountIndex"] : 0;
    const eff = parseSignedE6(asObj(margin?.["effectiveCollateral"])?.["ui"]);
    const upnl = parseSignedE6(asObj(margin?.["unrealizedPnl"])?.["ui"]);
    const funding = parseSignedE6(asObj(margin?.["unsettledFundingOwed"])?.["ui"]);
    if (eff !== null) collateralE6 += eff;
    if (upnl !== null) unrealizedPnlE6 += upnl;
    const posMap = asObj(margin?.["positions"]);
    if (posMap === null) continue;
    for (const [sym, rawPos] of Object.entries(posMap)) {
      const p = asObj(rawPos);
      const rawQty = parseSignedE6(p?.["basePosition"] ?? p?.["size"]);
      if (rawQty === null || rawQty === 0n) continue;
      const side = rawQty > 0n ? "long" : "short";
      const sizeBase = toDecimalString(rawQty < 0n ? -rawQty : rawQty, USD_SCALE);
      const entryPriceUsd = parsePositiveDec(p?.["entryPriceUsd"] ?? p?.["entryPrice"]);
      if (entryPriceUsd === null) continue;
      const posUpnl = parseSignedE6(p?.["unrealizedPnlUsd"] ?? p?.["unrealizedPnl"]);
      positions.push({
        venue: "phoenix",
        symbol: sym.trim().toUpperCase(),
        side,
        sizeBase,
        entryPriceUsd,
        markPriceUsd: parsePositiveDec(p?.["markPriceUsd"] ?? p?.["markPrice"]),
        collateralUsd: eff !== null && idx > 0 ? formatSignedE6(eff) : null,
        unrealizedPnlUsd: posUpnl !== null ? formatSignedE6(posUpnl) : null,
        fundingUsd: funding !== null ? formatSignedE6(funding) : null,
        liquidationPriceUsd: parsePositiveDec(
          p?.["liquidationPrice"] ?? p?.["liquidationPriceUsd"],
        ),
        isolated: idx > 0,
      });
    }
  }

  return {
    status: {
      venue: "phoenix",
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

const JUP_MAINT_MARGIN_BPS = 20n;
const BASE_SIZE_SCALE = 8;
const BASE_SIZE_MULT = 100_000_000n;

export function parseJupiterPositions(
  slots: readonly JupiterPositionSlot[],
  accounts: readonly (AccountInfo | null)[],
  markBySymbol: ReadonlyMap<string, string>,
): VenueAccountResult {
  let collateralE6 = 0n;
  let unrealizedPnlE6 = 0n;
  const positions: PerpsAccountPosition[] = [];

  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i];
    const acc = accounts[i] ?? null;
    if (slot === undefined || acc === null) continue;
    const pos = decodeJupiterPositionAccount(acc.data);
    if (pos === null) continue;

    const sizeBaseRaw = (pos.sizeUsdE6 * BASE_SIZE_MULT) / pos.priceUsdE6;
    if (sizeBaseRaw <= 0n) continue;

    const markPriceUsd = markBySymbol.get(slot.market.symbol) ?? null;
    const markE6 = markPriceUsd !== null ? parseSignedE6(markPriceUsd) : null;
    const upnlE6 =
      markE6 !== null && markE6 > 0n
        ? (pos.sizeUsdE6 *
            (pos.side === "long" ? markE6 - pos.priceUsdE6 : pos.priceUsdE6 - markE6)) /
          pos.priceUsdE6
        : null;

    const maintE6 = (pos.sizeUsdE6 * JUP_MAINT_MARGIN_BPS) / 10_000n;
    const liqNum =
      pos.side === "long"
        ? pos.sizeUsdE6 - pos.collateralUsdE6 + maintE6
        : pos.sizeUsdE6 + pos.collateralUsdE6 - maintE6;
    const liqE6 = (pos.priceUsdE6 * liqNum) / pos.sizeUsdE6;

    collateralE6 += pos.collateralUsdE6;
    if (upnlE6 !== null) unrealizedPnlE6 += upnlE6;

    positions.push({
      venue: "jupiter_perps",
      symbol: slot.market.symbol,
      side: pos.side,
      sizeBase: toDecimalString(sizeBaseRaw, BASE_SIZE_SCALE),
      entryPriceUsd: toDecimalString(pos.priceUsdE6, USD_SCALE),
      markPriceUsd,
      collateralUsd: pos.collateralUsdE6 > 0n ? formatSignedE6(pos.collateralUsdE6) : null,
      unrealizedPnlUsd: upnlE6 !== null ? formatSignedE6(upnlE6) : null,
      fundingUsd: null,
      liquidationPriceUsd: liqE6 > 0n ? toDecimalString(liqE6, USD_SCALE) : null,
      isolated: true,
    });
  }

  return {
    status: {
      venue: "jupiter_perps",
      ok: true,
      initialized: positions.length > 0,
      collateralUsd: formatSignedE6(collateralE6),
      unrealizedPnlUsd: formatSignedE6(unrealizedPnlE6),
      positionCount: positions.length,
    },
    collateralE6,
    unrealizedPnlE6,
    positions,
  };
}
