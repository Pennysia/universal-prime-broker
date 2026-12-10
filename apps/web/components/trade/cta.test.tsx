import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import type { CentiBps } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import {
  assertCta,
  type CtaInput,
  ctaState,
  pickerOpen,
  riskAccepted,
  tickFor,
} from "../../lib/trade/cta";
import { decodeBook } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { RiskTick } from "./RiskTick";
import { SwapButton } from "./SwapButton";

const BOOK = decodeBook(QUOTE_BOOK_EXAMPLE);
const OFFER = BOOK.offers[0] as Offer;
const NOW = BOOK.createdAt;
const KEY = "CONSTRUCTED-EXAMPLE-key";
const tick = (offer: Offer) => tickFor(offer, KEY);

function vs(
  cost: bigint | null,
  gateKnown: boolean,
  reason: Offer["vsMarket"]["reason"] = null,
): Offer {
  return { ...OFFER, vsMarket: { costCentiBps: cost as CentiBps | null, reason, gateKnown } };
}
const RISKY = vs(60_000n, true);
const UNKNOWN = vs(null, false, "no_reference");
const AGE_UNKNOWN = vs(800n, false, "age_unknown");

const READY: CtaInput = {
  ordersAvailable: true,
  connected: true,
  connecting: false,
  hasTokens: true,
  amount: { kind: "ok" },
  loading: false,
  error: null,
  offer: OFFER,
  quoteKey: KEY,
  funds: null,
  tick: null,
  ordering: false,
  now: NOW,
};

describe("ctaState", () => {
  it.each<[string, Partial<CtaInput>, string, boolean, string]>([
    ["ready", {}, "Swap", true, "swap"],
    ["ordering", { ordering: true }, "Swapping…", false, "none"],
    ["no tokens", { hasTokens: false }, "Select tokens", false, "none"],
    ["no amount", { amount: { kind: "empty" } }, "Enter amount", false, "none"],
    [
      "bad amount",
      { amount: { kind: "invalid", why: "Not a number" } },
      "Invalid amount",
      false,
      "none",
    ],
    ["not connected", { connected: false }, "Connect", true, "connect"],
    ["connecting", { connected: false, connecting: true }, "Connecting…", false, "none"],
    ["meta loading", { ordersAvailable: null }, "Swap", false, "none"],
    ["orders off", { ordersAvailable: false }, "Swap", false, "none"],
    ["quoting", { offer: null, loading: true }, "Quoting…", false, "none"],
    ["retryable error", { offer: null, error: "no_offers" }, "Retry", true, "requote"],
    ["final error", { offer: null, error: "invalid_response" }, "No offers", false, "none"],
    ["2.9 s left", { now: OFFER.expiresAt - 2_900 }, "Swap", true, "requote_swap"],
    ["3 s left", { now: OFFER.expiresAt - 3_000 }, "Swap", true, "swap"],
    [
      "short of SOL",
      { funds: { ok: false, reason: "insufficient_sol", needed: 2n, available: 1n } },
      "Not enough SOL",
      false,
      "none",
    ],
    [
      "2.9 s left, risk unticked",
      { offer: RISKY, now: OFFER.expiresAt - 2_900 },
      "Swap",
      false,
      "none",
    ],
    ["≥ 5 % unticked", { offer: RISKY }, "Swap", false, "none"],
    ["≥ 5 % ticked", { offer: RISKY, tick: tick(RISKY) }, "Swap", true, "swap"],
    ["unknown reference unticked", { offer: UNKNOWN }, "Swap", false, "none"],
    ["unknown reference ticked", { offer: UNKNOWN, tick: tick(UNKNOWN) }, "Swap", true, "swap"],
    ["unknown age unticked", { offer: AGE_UNKNOWN }, "Swap", false, "none"],
    ["4.99 %", { offer: vs(49_999n, true) }, "Swap", true, "swap"],
  ])("%s", (_, patch, label, enabled, action) => {
    expect(ctaState({ ...READY, ...patch })).toMatchObject({ label, enabled, action });
  });

  it("an unknown reference always requires the tick", () => {
    for (const offer of [UNKNOWN, AGE_UNKNOWN, vs(-100n, false, "stale_reference")]) {
      expect(ctaState({ ...READY, offer }).enabled).toBe(false);
      expect(ctaState({ ...READY, offer }).reason).toBe("Accept the price risk first");
    }
  });

  it("assertCta refuses a click the button no longer shows", () => {
    expect(() => assertCta(ctaState(READY), "swap")).not.toThrow();
    expect(() => assertCta(ctaState({ ...READY, offer: RISKY }), "swap")).toThrow();
    expect(() => assertCta(ctaState(READY), "connect")).toThrow();
  });
});

describe("riskAccepted", () => {
  it("holds for the same offer while its cost does not get worse", () => {
    const given = tick(RISKY);
    expect(riskAccepted(given, RISKY, KEY)).toBe(true);
    expect(riskAccepted(given, vs(59_000n, true), KEY)).toBe(true);
    expect(riskAccepted(given, vs(61_000n, true), KEY)).toBe(false);
    expect(riskAccepted(given, vs(null, false, "no_reference"), KEY)).toBe(false);
    expect(riskAccepted(given, { ...RISKY, id: "raptor:other" }, KEY)).toBe(false);
  });

  it("a tick given for an unknown price holds only while the price stays unknown", () => {
    const given = tick(UNKNOWN);
    expect(riskAccepted(given, UNKNOWN, KEY)).toBe(true);
    expect(riskAccepted(given, AGE_UNKNOWN, KEY)).toBe(true);
    expect(riskAccepted(given, RISKY, KEY)).toBe(false);
    expect(ctaState({ ...READY, offer: RISKY, tick: given })).toMatchObject({ enabled: false });
  });

  it("new inputs need a new tick", () => {
    expect(riskAccepted(tick(RISKY), RISKY, "CONSTRUCTED-EXAMPLE-other-key")).toBe(false);
    expect(riskAccepted(tick(UNKNOWN), UNKNOWN, "CONSTRUCTED-EXAMPLE-other-key")).toBe(false);
    expect(riskAccepted(tick(RISKY), RISKY, null)).toBe(false);
  });
});

describe("pickerOpen", () => {
  it("closes for good once a wallet connects", () => {
    expect(pickerOpen(true, false)).toBe(true);
    expect(pickerOpen(true, true)).toBe(false);
    // After that connect, the screen keeps false: a later disconnect does not reopen it.
    expect(pickerOpen(pickerOpen(true, true), false)).toBe(false);
    expect(pickerOpen(false, false)).toBe(false);
  });
});

describe("components", () => {
  it("SwapButton renders the state, disabled with its reason", () => {
    const html = markup(
      <SwapButton state={ctaState({ ...READY, offer: RISKY })} onAction={() => {}} />,
    );
    expect(html).toContain("disabled");
    expect(html).toContain("Accept the price risk first");
  });

  it("RiskTick appears only when needed, with what it accepts", () => {
    const onChange = () => {};
    expect(markup(<RiskTick offer={OFFER} quoteKey={KEY} tick={null} onChange={onChange} />)).toBe(
      "",
    );
    expect(
      markup(<RiskTick offer={RISKY} quoteKey={KEY} tick={null} onChange={onChange} />),
    ).toContain("Accept 6.00 % below market");
    expect(
      markup(<RiskTick offer={UNKNOWN} quoteKey={KEY} tick={null} onChange={onChange} />),
    ).toContain("Accept unknown market price");
    expect(
      markup(<RiskTick offer={RISKY} quoteKey={KEY} tick={tick(RISKY)} onChange={onChange} />),
    ).toContain('checked=""');
  });

  it("shows a tick given for an unknown price unchecked once the price is known", () => {
    expect(
      markup(<RiskTick offer={RISKY} quoteKey={KEY} tick={tick(UNKNOWN)} onChange={() => {}} />),
    ).not.toContain('checked=""');
  });

  it("never offers a tick below 5 % with a usable price", () => {
    expect(
      markup(<RiskTick offer={vs(49_999n, true)} quoteKey={KEY} tick={null} onChange={() => {}} />),
    ).toBe("");
  });
});
