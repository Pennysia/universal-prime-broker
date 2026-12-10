import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { describe, expect, it } from "vitest";
import { decodeTokens } from "../../lib/trade/testing";
import { markup, structure } from "../../lib/ui/testing";
import { AmountInput, amountProblem, cleanAmountText } from "./AmountInput";
import { SlippageChips, slippageLabel } from "./SlippageChips";
import { TokenSelectView } from "./TokenSelect";

const TOKENS = decodeTokens(TOKENS_EXAMPLE);
const [SOL, USDC] = TOKENS;
const noop = () => {};

describe("amountProblem", () => {
  it.each<[string, number | null, string | null]>([
    ["", 9, null],
    ["1.5", 9, null],
    ["1,000.25", 6, null],
    ["1.5", null, null],
    ["0", 9, "Enter more than zero"],
    ["0.0000001", 6, "At most 6 decimals"],
    ["1.5.2", 9, "Not a number"],
    ["1,5", 9, "Not a number"],
    ["99999999999999999999", 9, "Too large"],
  ])("%j at %s decimals → %s", (text, decimals, problem) => {
    expect(amountProblem(text, decimals)).toBe(problem);
  });

  it("keeps only digits, points and commas while typing", () => {
    expect(cleanAmountText(" 1e5 SOL-2.5")).toBe("152.5");
  });
});

describe("AmountInput", () => {
  it("marks an unusable amount invalid with the reason on hover", () => {
    const html = structure(
      <AmountInput label="Sell amount" value="0.1234567" decimals={6} onChange={noop} />,
    );
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('title="At most 6 decimals"');
    expect(html).toContain('inputMode="decimal"');
  });

  it("a usable amount is not invalid and has no title", () => {
    const html = structure(
      <AmountInput label="Sell amount" value="1.5" decimals={9} onChange={noop} />,
    );
    expect(html).toContain('aria-invalid="false"');
    expect(html).not.toContain("title=");
  });
});

describe("SlippageChips", () => {
  it.each([
    [30, "0.3 %"],
    [50, "0.5 %"],
    [100, "1 %"],
    [125, "1.25 %"],
    [5, "0.05 %"],
  ])("%i bps → %s", (bps, label) => {
    expect(slippageLabel(bps)).toBe(label);
  });

  it("marks the chosen chip", () => {
    const html = structure(<SlippageChips value={50} onChange={noop} />);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-pressed="true">0.5 %<');
  });
});

describe("TokenSelectView", () => {
  const view = (open: boolean, value = SOL ?? null) =>
    markup(
      <TokenSelectView
        label="Sell token"
        tokens={TOKENS}
        value={value}
        other={USDC?.mint ?? null}
        open={open}
        onToggle={noop}
        onPick={noop}
      />,
    );

  it("shows the chosen token, or Select", () => {
    expect(view(false)).toContain(">SOL<");
    expect(view(false, null)).toContain(">Select<");
    expect(view(false)).not.toContain("<ul");
  });

  it("open, lists every token with the other side's disabled", () => {
    const html = view(true);
    expect(html.match(/<li>/g)).toHaveLength(TOKENS.length);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*?SOL/);
  });
});
