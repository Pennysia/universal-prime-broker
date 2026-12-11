import type { EnrichedToken } from "../../lib/market/catalog";

function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/** Builds a UTF-8 CSV table for a list of reviewed tokens (no network call; runs in browser). */
export function buildTokensCsv(tokens: readonly EnrichedToken[]): string {
  const header = [
    "Symbol",
    "Name",
    "Mint",
    "Category",
    "Price (USD)",
    "24h (%)",
    "7d (%)",
    "24h Volume (USD)",
    "Market Cap (USD)",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const t of tokens) {
    lines.push(
      [
        t.symbol,
        t.name,
        t.mint,
        t.category,
        t.priceUsd === null ? "" : String(t.priceUsd),
        t.change24hPct === null ? "" : String(t.change24hPct),
        t.change7dPct === null ? "" : String(t.change7dPct),
        t.volume24hUsd === null ? "" : String(t.volume24hUsd),
        t.marketCapUsd === null ? "" : String(t.marketCapUsd),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Triggers a client-side CSV download for the currently shown token list. */
export function downloadTokensCsv(tokens: readonly EnrichedToken[], stem: string): void {
  if (typeof window === "undefined" || tokens.length === 0) return;
  const csv = buildTokensCsv(tokens);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `pennysia-${stem}-${stamp}.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
