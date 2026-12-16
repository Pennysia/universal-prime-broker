import { existsSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TreasuryEntityLogo } from "./TreasuryEntityLogo";
import {
  resolveTreasuryLogoPath,
  TREASURY_FLAG_CODES,
  TREASURY_LOGO_BY_NAME,
  TREASURY_LOGO_BY_SYMBOL,
  treasuryInitials,
} from "./treasury-logos";

const INLINE_STYLE = / style\s*=/;

describe("TreasuryEntityLogo and self-hosted treasury brand assets", () => {
  it("maps every configured treasury company and sovereign flag to an existing self-hosted PNG", () => {
    const dir = join(process.cwd(), "apps/web/public/brand/treasuries");
    for (const [sym, slug] of Object.entries(TREASURY_LOGO_BY_SYMBOL)) {
      expect(existsSync(join(dir, `${slug}.png`)), `symbol ${sym} -> ${slug}.png`).toBe(true);
    }
    for (const [name, slug] of Object.entries(TREASURY_LOGO_BY_NAME)) {
      expect(existsSync(join(dir, `${slug}.png`)), `name ${name} -> ${slug}.png`).toBe(true);
    }
    for (const cc of TREASURY_FLAG_CODES) {
      expect(existsSync(join(dir, `flag-${cc}.png`)), `flag-${cc}.png`).toBe(true);
    }
  });

  it("renders company logo, sovereign flag, and clean initials fallback with zero inline styles", () => {
    const solCorp = renderToStaticMarkup(
      <TreasuryEntityLogo
        entityType="companies"
        name="Forward Industries"
        symbol="FWDI.US"
        country="US"
        size={20}
      />,
    );
    expect(solCorp).toContain('src="/brand/treasuries/fwdi.png"');
    expect(solCorp).not.toMatch(INLINE_STYLE);

    const usGov = renderToStaticMarkup(
      <TreasuryEntityLogo
        entityType="governments"
        name="United States"
        symbol={null}
        country="US"
        size={24}
      />,
    );
    expect(usGov).toContain('src="/brand/treasuries/flag-us.png"');
    expect(usGov).not.toMatch(INLINE_STYLE);

    const unknown = renderToStaticMarkup(
      <TreasuryEntityLogo
        entityType="companies"
        name="Acme Digital Corp"
        symbol="ACME.US"
        country="US"
      />,
    );
    expect(unknown).toContain(">AD</span>");
    expect(unknown).not.toContain("<img");
    expect(
      resolveTreasuryLogoPath({
        entityType: "companies",
        name: "Strategy",
        symbol: null,
        country: "US",
      }),
    ).toEqual({ src: "/brand/treasuries/mstr.png", isFlag: false });
    expect(treasuryInitials("Forward Industries", "FWDI.US")).toBe("FI");
  });
});
