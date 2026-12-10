/**
 * Report views for tests, decoded from the contract's constructed examples (which only tests
 * may import, so the examples are passed in rather than imported here).
 */
import { decode } from "@upb/core/contract/codec";
import { FillRowSchema, ReportViewSchema } from "@upb/core/contract/report";
import type { FillRow, ReportView } from "@upb/core/model/report";

export function decodeView(example: unknown): ReportView {
  const decoded = decode(ReportViewSchema, JSON.stringify(example));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

export function decodeRow(example: unknown): FillRow {
  const decoded = decode(FillRowSchema, JSON.stringify(example));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value;
}

/** An external row with no reference, for `reason`. */
export function unpricedRow(
  base: FillRow,
  signature: string,
  reason: FillRow["unpricedReason"],
): FillRow {
  return {
    ...base,
    signature,
    via: "external",
    stages: {
      quoteMarket: null,
      quoted: null,
      builtMin: null,
      simulated: null,
      landed: base.stages.landed,
    },
    reference: null,
    unpricedReason: reason,
    cost: {
      marketOut: null,
      vsMarketCentiBps: null,
      costUsd: null,
      feesUsd: null,
      lowerBoundCentiBps: null,
      class: null,
    },
  };
}

/**
 * A row a reference guard left unpriced (decision 0006): the reference and its band stay, the
 * cost is blank.
 */
export function guardedRow(
  base: FillRow,
  signature: string,
  reason: "volatile" | "dust" | "not_comparable",
): FillRow {
  return {
    ...unpricedRow(base, signature, reason),
    reference: base.reference,
    cost: { ...unpricedRow(base, signature, reason).cost, feesUsd: base.cost.feesUsd },
  };
}
