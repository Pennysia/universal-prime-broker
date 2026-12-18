/**
 * Pure RFC-4180 CSV serializer for wallet order history with spreadsheet formula-injection
 * neutralization (OWASP CSV Injection mitigation).
 */
import { toDecimalString } from "@upb/core/decimal";
import type { Mint } from "@upb/core/model/amount";
import type { OrderView } from "@upb/core/model/order";
import { reviewedToken } from "@upb/core/tokens/reviewed";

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

export const KOINLY_CSV_HEADERS = [
  "Date",
  "Sent Amount",
  "Sent Currency",
  "Received Amount",
  "Received Currency",
  "Fee Amount",
  "Fee Currency",
  "Net Worth Amount",
  "Net Worth Currency",
  "Label",
  "Description",
  "TxHash",
] as const;

function tokenSymbolAndDec(mintAddr: Mint): {
  readonly symbol: string;
  readonly decimals: number | null;
} {
  const t = reviewedToken(mintAddr);
  return t !== null
    ? { symbol: t.symbol, decimals: t.decimals }
    : { symbol: mintAddr, decimals: null };
}

function fmtExact(rawAmt: bigint, decimals: number | null): string {
  return decimals !== null ? toDecimalString(rawAmt, decimals) : rawAmt.toString();
}

/**
 * Serializes settled ("landed") swaps with observed receipts to Koinly Universal Tax CSV format
 * (RFC-4180 + OWASP formula-injection neutralization). Uses exact bigint amounts and never
 * synthesizes received amounts from pre-trade quotes when a receipt is missing (Hard Rule 6).
 */
export function ordersToKoinlyCsv(orders: readonly OrderView[]): string {
  const lines: string[] = [encodeRow(KOINLY_CSV_HEADERS)];
  const WSOL = "So11111111111111111111111111111111111111112";
  for (const order of orders) {
    if (order.state !== "landed" || order.receipt === null) continue;
    const sell = tokenSymbolAndDec(order.terms.sell.mint);
    const buy = tokenSymbolAndDec(order.terms.expectedOut.mint);
    const landedOut = order.receipt.row.stages.landed;
    const walletFees = order.receipt.row.fees.filter(
      (f) => f.payer === "wallet" && f.amount.raw > 0n,
    );
    const solFee = walletFees
      .filter((f) => f.amount.mint === WSOL)
      .reduce((acc, f) => acc + f.amount.raw, 0n);
    let feeAmount = "";
    let feeCurrency = "";
    if (solFee > 0n) {
      feeAmount = toDecimalString(solFee, 9);
      feeCurrency = "SOL";
    } else {
      const firstOther = walletFees[0];
      if (firstOther !== undefined) {
        const feeToken = tokenSymbolAndDec(firstOther.amount.mint);
        const totalMintFee = walletFees
          .filter((f) => f.amount.mint === firstOther.amount.mint)
          .reduce((acc, f) => acc + f.amount.raw, 0n);
        feeAmount = fmtExact(totalMintFee, feeToken.decimals);
        feeCurrency = feeToken.symbol;
      }
    }
    const timestamp = isoTime(order.settledAt ?? order.submittedAt ?? order.createdAt);
    lines.push(
      encodeRow([
        timestamp,
        fmtExact(order.terms.sell.raw, sell.decimals),
        sell.symbol,
        fmtExact(landedOut, buy.decimals),
        buy.symbol,
        feeAmount,
        feeCurrency,
        "",
        "",
        "swap",
        `Pennysia swap via ${order.provider}`,
        order.signature ?? "",
      ]),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
