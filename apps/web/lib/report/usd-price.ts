/**
 * The bought token's dollar price behind a row's Cost and Fees in USD (decision 0003, rule 8):
 * its own USD candle, or one derived from the sold token's USD candle and the reference price.
 * The server names a derived value in its source endpoint; it is as old as its older part.
 */
import type { SourceRef } from "@upb/core/model/observed";
import type { FillRow } from "@upb/core/model/report";

/** The ending the server gives a derived value's endpoint. */
export const DERIVED_ENDING = "derived from the sold token";

export function isDerivedUsd(source: SourceRef): boolean {
  return source.endpoint.endsWith(DERIVED_ENDING);
}

/** Fill time minus the USD price's own time; null when it has no time. */
export function usdPriceAgeMs(row: FillRow): number | null {
  const at = row.reference?.buyUsd?.observedAt ?? null;
  return at === null ? null : row.blockTime - at;
}
