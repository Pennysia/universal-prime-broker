import { describe, expect, it } from "vitest";
import { markup, structure } from "../../lib/ui/testing";
import { Badge } from "./Badge";
import { Card } from "./Card";
import { type Column, Table } from "./Table";

interface Row {
  id: string;
  pair: string;
  bps: string;
}

const columns: Column<Row>[] = [
  { id: "pair", header: "Pair", cell: (r) => r.pair },
  { id: "bps", header: "vs market", cell: (r) => r.bps, numeric: true },
];

describe("Card", () => {
  it("renders a section with a header only when given a title or an aside", () => {
    expect(
      structure(
        <Card title="Execution cost" aside={<b>1</b>}>
          body
        </Card>,
      ),
    ).toBe("<section><header><h2>Execution cost</h2><div><b>1</b></div></header>body</section>");
    expect(structure(<Card>body</Card>)).toBe("<section>body</section>");
  });
});

describe("Badge", () => {
  it("renders the label with its tone class and an optional hover note", () => {
    expect(structure(<Badge title="why">Analyst</Badge>)).toBe('<span title="why">Analyst</span>');
    const neutral = markup(<Badge>a</Badge>);
    const warn = markup(<Badge tone="warn">a</Badge>);
    expect(neutral).not.toBe(warn);
  });
});

describe("Table", () => {
  const rows: Row[] = [
    { id: "1", pair: "SOL → USDC", bps: "8.7 bps" },
    { id: "2", pair: "SOL → JUP", bps: "—" },
  ];

  it("renders a labelled table with header cells and one row per item", () => {
    expect(
      structure(<Table label="Fills" columns={columns} rows={rows} rowKey={(r) => r.id} />),
    ).toMatchInlineSnapshot(
      `"<div><table aria-label="Fills"><thead><tr><th scope="col">Pair</th><th scope="col">vs market</th></tr></thead><tbody><tr><td>SOL → USDC</td><td>8.7 bps</td></tr><tr><td>SOL → JUP</td><td>—</td></tr></tbody></table></div>"`,
    );
  });

  it("marks number columns and row tones with classes", () => {
    const html = markup(
      <Table
        label="Fills"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowTone={(r) => (r.id === "2" ? "muted" : null)}
      />,
    );
    const cells = Array.from(html.matchAll(/<td class="([^"]*)"/g), (m) => m[1]);
    expect(cells[0]).not.toBe(cells[1]);
    expect(html.match(/<tr class="/g)?.length).toBe(1);
  });

  it("shows the empty line across every column when there are no rows", () => {
    expect(
      structure(
        <Table label="Fills" columns={columns} rows={[]} rowKey={(r) => r.id} empty="None" />,
      ),
    ).toContain('<td colSpan="2">None</td>');
  });
});
