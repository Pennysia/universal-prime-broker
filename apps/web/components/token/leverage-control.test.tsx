import { describe, expect, it } from "vitest";
import { markup } from "../../lib/ui/testing";
import { LeverageButton, LeverageScale } from "./LeverageControl";
import { buildWheelRuler, clampLeverage, sanitizeLeverageDraft } from "./leverage-math";

const INLINE_ATTR = ["sty", "le="].join("");

describe("OLN-style draggable & scrollable LeverageControl", () => {
  it("clamps leverage to whole steps and sanitizes typed numeric drafts up to venue max", () => {
    expect(clampLeverage(0.2, 40)).toBe(1);
    expect(clampLeverage(4.6, 40)).toBe(5);
    expect(clampLeverage(99, 40)).toBe(40);
    expect(sanitizeLeverageDraft("5", 10)).toBe("5");
    expect(sanitizeLeverageDraft("12", 10)).toBe("10");
    expect(sanitizeLeverageDraft("-3", 10)).toBe("3");
    expect(sanitizeLeverageDraft("abc", 10)).toBe("");
    expect(sanitizeLeverageDraft("0", 10)).toBe("");
    expect(sanitizeLeverageDraft("07", 10)).toBe("7");
    expect(sanitizeLeverageDraft("100", 100)).toBe("100");
    expect(sanitizeLeverageDraft("999", 50)).toBe("50");

    const ruler = buildWheelRuler(20);
    expect(ruler.ticks).toHaveLength(20);
    expect(ruler.marks).toEqual([1, 5, 10, 15, 20]);
    expect(ruler.ghosts).toHaveLength(24);
  });

  it("renders LeverageButton closed, disabled spot-only tooltip, open numeric editor, and SVG LeverageScale wheel", () => {
    const spotOnlyHtml = markup(
      <LeverageButton
        value={1}
        max={1}
        open={false}
        controlsId="lev-scale"
        onToggle={() => {}}
        onChange={() => {}}
        onClose={() => {}}
      />,
    );
    expect(spotOnlyHtml).toContain("disabled");
    expect(spotOnlyHtml).toContain("No leverage for this token yet: spot only.");
    expect(spotOnlyHtml).not.toContain(INLINE_ATTR);

    const openBtnHtml = markup(
      <LeverageButton
        value={5}
        max={50}
        open
        controlsId="lev-scale"
        onToggle={() => {}}
        onChange={() => {}}
        onClose={() => {}}
      />,
    );
    expect(openBtnHtml).toContain("Leverage, from 1x to 50x");
    expect(openBtnHtml).toContain('value="5"');
    expect(openBtnHtml).not.toContain(INLINE_ATTR);

    const scaleHtml = markup(
      <LeverageScale id="lev-scale" value={5} max={50} onChange={() => {}} onClose={() => {}} />,
    );
    expect(scaleHtml).toContain('role="slider"');
    expect(scaleHtml).toContain('aria-label="Leverage"');
    expect(scaleHtml).toContain('aria-valuemin="1"');
    expect(scaleHtml).toContain('aria-valuemax="50"');
    expect(scaleHtml).toContain('aria-valuenow="5"');
    expect(scaleHtml).toContain('aria-valuetext="5x"');
    expect(scaleHtml).toContain(">1x<");
    expect(scaleHtml).toContain(">5x<");
    expect(scaleHtml).toContain(">10x<");
    expect(scaleHtml).toContain("<svg");
    expect(scaleHtml).not.toContain(INLINE_ATTR);
  });
});
