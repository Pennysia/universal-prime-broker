import { FILL_ROW_EXAMPLE } from "@upb/core/contract/examples/report";
import { base58Encode } from "@upb/core/model/base58";
import type { FillRow } from "@upb/core/model/report";
import { describe, expect, it } from "vitest";
import { decodeRow, guardedRow, unpricedRow } from "../../lib/report/testing";
import { markup, structure } from "../../lib/ui/testing";
import { FillTable } from "./FillTable";

const priced = decodeRow(FILL_ROW_EXAMPLE);
const sig = (n: number) => base58Encode(new Uint8Array(64).fill(n));
const noPool = unpricedRow(priced, sig(2), "no_pool");
const budget = unpricedRow(priced, sig(3), "budget");
const thin: FillRow = {
  ...priced,
  signature: sig(4),
  via: "external",
  reference: priced.reference === null ? null : { ...priced.reference, bandCentiBps: null },
  unpricedReason: "thin_pool",
  cost: { ...priced.cost, class: null, lowerBoundCentiBps: null },
};

/** Each body row as markup without classes. */
const bodyRows = (html: string) => html.split("<tbody>")[1]?.split("</tr>").slice(0, -1) ?? [];

describe("FillTable", () => {
  const html = structure(
    <FillTable rows={[priced, noPool, budget, thin]} selected={null} onOpen={() => {}} />,
  );
  const rows = bodyRows(html);

  it("has the columns in order", () => {
    expect(html).toContain(
      '<th scope="col">Via</th><th scope="col">Pair</th><th scope="col">Time</th><th scope="col">Landed</th><th scope="col">vs market</th><th scope="col">Band</th><th scope="col">Pool share</th><th scope="col">Class</th>',
    );
  });

  it("renders a priced upb row with its figures and class", () => {
    expect(rows).toHaveLength(4);
    const row = rows[0] ?? "";
    expect(row).toContain("<span>UPB</span>");
    expect(row).toContain('<button type="button">SOL → USDC</button>');
    expect(row).toContain('<data value="149870000">149.87<span>USDC</span></data>');
    expect(row).toContain('<data value="867">8.7 bps</data>');
    expect(row).toContain('<data value="1500">± 15.0 bps</data>');
    expect(row).toContain("<span>Noise</span>");
  });

  it("keeps unpriced rows visible, with the reason as the class and on the dashes", () => {
    const row = rows[1] ?? "";
    expect(row).toContain("<span>External</span>");
    expect(row).toContain('<data value="149870000">149.87');
    expect(row).toContain('<span title="No GeckoTerminal pool for this pair">—</span>');
    expect(row).toContain('<span title="No GeckoTerminal pool for this pair">No pool</span>');
    expect(rows[2]).toContain(
      '<span title="CoinGecko budget reached before this swap">Budget reached</span>',
    );
  });

  it("shows a thin-pool row's cost with an unknown band", () => {
    const row = rows[3] ?? "";
    expect(row).toContain('<data value="867">8.7 bps</data>');
    expect(row).toContain(
      '<span title="Pool reserve under $10,000.00, or too few prices for a band">—</span>',
    );
    expect(row).toContain(">Pool too thin</span>");
  });

  it.each([
    ["volatile", "Market moved too much", "The market moved more than 10.00 % around this fill"],
    ["dust", "Too small to score", "Worth under $1.00 at the market price"],
    [
      "not_comparable",
      "Not a plain swap",
      "More than 10 × band and 25.00 % from the market: not a plain swap",
    ],
  ] as const)("shows a %s row's reason, its band, and no vs market", (reason, label, title) => {
    const row = guardedRow(priced, sig(6), reason);
    const [cells = ""] = bodyRows(
      structure(<FillTable rows={[row]} selected={null} onOpen={() => {}} />),
    );
    expect(cells).toContain(`<span title="${title}">${label}</span>`);
    // vs market is a dash with the reason; the band stays.
    expect(cells).toContain(
      `<td><span title="${title}">—</span></td><td><data value="1500">± 15.0 bps</data></td>`,
    );
    expect(cells).not.toContain('<data value="867">');
  });

  it("marks the open row and mutes unpriced ones", () => {
    const classes = (h: string) =>
      Array.from(h.matchAll(/<tr( class="[^"]*")?>/g), (m) => m[1] ?? "");
    const tones = classes(
      markup(<FillTable rows={[priced, noPool]} selected={priced.signature} onOpen={() => {}} />),
    );
    expect(tones[1]).not.toBe("");
    expect(tones[2]).not.toBe("");
    expect(tones[1]).not.toBe(tones[2]);
  });

  it("renders poolVolumeSharePct, links oversized fills (>=10%) to /t/[symbol], and shows dash on null", () => {
    const normal: FillRow = { ...priced, signature: sig(7), poolVolumeSharePct: 3.4 };
    const oversized: FillRow = { ...priced, signature: sig(8), poolVolumeSharePct: 14.5 };
    const missing: FillRow = { ...priced, signature: sig(9), poolVolumeSharePct: null };
    const out = structure(
      <FillTable rows={[normal, oversized, missing]} selected={null} onOpen={() => {}} />,
    );
    const outRows = bodyRows(out);
    expect(outRows[0]).toContain('<data value="3.4">3.4%</data>');
    expect(outRows[0]).not.toContain("/t/SOL");
    expect(outRows[1]).toContain('<data value="14.5">14.5%</data>');
    expect(outRows[1]).toContain('href="/t/SOL"');
    expect(outRows[1]).toContain(">Depth →</a>");
    expect(outRows[2]).toContain('<span title="No pool candle volume available">—</span>');
    expect(outRows[2]).not.toContain("0%");
    expect(out).not.toMatch(/ style\s*=/);
  });
});
