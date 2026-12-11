import { decode } from "@upb/core/contract/codec";
import { META_EXAMPLE } from "@upb/core/contract/examples/meta";
import { MetaViewSchema } from "@upb/core/contract/meta";
import { describe, expect, it } from "vitest";
import { structure } from "../../lib/ui/testing";
import { AssumptionsTable, assumptionRows } from "./AssumptionsTable";

function assumptions() {
  const decoded = decode(MetaViewSchema, JSON.stringify(META_EXAMPLE));
  if (!decoded.ok) throw new Error(decoded.issues.join("; "));
  return decoded.value.assumptions;
}

describe("AssumptionsTable", () => {
  it("has the six rows of the design and the reference guards", () => {
    expect(assumptionRows(null).map((r) => r.what)).toEqual([
      "Per-hop impact",
      "MEV",
      "Fill time",
      "Route and referral fees",
      "Band floor",
      "Dollar value",
      "Not scored",
    ]);
  });

  it("lists the reference guards from core's constants (decision 0006)", () => {
    const html = structure(<AssumptionsTable assumptions={null} />);
    expect(html).toContain("<td>Not scored</td>");
    expect(html).toContain("$10,000.00");
    expect(html).toContain("$1.00");
    expect(html).toContain('<data value="100000">');
    expect(html).toContain('<data value="250000">');
    expect(html).toContain("10 × band");
  });

  it("says how a row is valued in dollars, including the derived fallback", () => {
    const html = structure(<AssumptionsTable assumptions={null} />);
    expect(html).toContain(
      "<td>The bought token&#x27;s USD candle; else the sold token&#x27;s, divided by the reference</td>",
    );
  });

  it("takes the band floors and the index lag from meta", () => {
    const html = structure(<AssumptionsTable assumptions={assumptions()} />);
    expect(html).toContain('<table aria-label="Assumptions">');
    expect(html).toContain(
      'Candles <data value="1000">10.0 bps</data>, prior trade <data value="5000">50.0 bps</data>',
    );
    expect(html).toContain("candles used once final, <span>2 min</span> after close");
  });

  it("shows unknown floors and lag with a reason before meta answers", () => {
    const html = structure(<AssumptionsTable assumptions={null} />);
    expect(html).toContain('Candles <span title="Not loaded from the API">—</span>');
    expect(html).toContain('final, <span title="Not loaded from the API">—</span> after close');
  });
});
