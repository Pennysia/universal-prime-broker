/**
 * Pure RFC-4180 CSV serializer for wallet order history with spreadsheet formula-injection
 * neutralization (OWASP CSV Injection mitigation).
 */
import type { OrderView } from "@upb/core/model/order";

const FORMULA_LEADING = /^[ \t\r]*[=+\-@]|^[\t\r]/;
const NEEDS_QUOTING = /[,"\r\n]/;

export const ORDER_CSV_HEADERS = [
  "orderId",
  "state",
  "taker",
  "provider",
  "sellMint",
  "sellAmountRaw",
  "buyMint",
  "expectedOutRaw",
  "minOutRaw",
  "landedOutRaw",
  "signature",
  "failure",
  "createdAt",
  "submittedAt",
  "settledAt",
] as const;

/** Neutralizes cells that spreadsheets could evaluate as formulas (`=`, `+`, `-`, `@`, tab, CR). */
export function neutralizeCsvCell(value: string): string {
  if (value.length === 0) return value;
  return FORMULA_LEADING.test(value) ? `'${value}` : value;
}

/** Encodes one cell per RFC-4180 after neutralizing formula triggers. */
export function encodeCsvCell(value: string): string {
  const safe = neutralizeCsvCell(value);
  if (!NEEDS_QUOTING.test(safe)) return safe;
  return `"${safe.replaceAll('"', '""')}"`;
}

function isoTime(ms: number | null): string {
  return ms === null ? "" : new Date(ms).toISOString();
}

function encodeRow(cells: readonly string[]): string {
  return cells.map(encodeCsvCell).join(",");
}

/** Serializes order views to RFC-4180 CSV (CRLF line endings, exact raw bigint strings). */
export function ordersToCsv(orders: readonly OrderView[]): string {
  const lines: string[] = [encodeRow(ORDER_CSV_HEADERS)];
  for (const order of orders) {
    lines.push(
      encodeRow([
        order.orderId,
        order.state,
        order.taker,
        order.provider,
        order.terms.sell.mint,
        order.terms.sell.raw.toString(),
        order.terms.expectedOut.mint,
        order.terms.expectedOut.raw.toString(),
        order.terms.minOut.raw.toString(),
        order.receipt === null ? "" : order.receipt.row.stages.landed.toString(),
        order.signature ?? "",
        order.failure ?? "",
        isoTime(order.createdAt),
        isoTime(order.submittedAt),
        isoTime(order.settledAt),
      ]),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
