import { META_EXAMPLE, META_UNRESOLVED_EXAMPLE } from "@upb/core/contract/examples/meta";
import { QUOTE_BOOK_EXAMPLE } from "@upb/core/contract/examples/quote";
import { TOKENS_EXAMPLE } from "@upb/core/contract/examples/tokens";
import { accountRent, TIP_MIN_LAMPORTS, tipFee } from "@upb/core/fees";
import type { Lamports, Raw, TokenInfo } from "@upb/core/model/amount";
import type { Offer } from "@upb/core/model/offer";
import { describe, expect, it } from "vitest";
import { fundsCheck, fundsNeeded } from "../../lib/trade/funds";
import { decodeBook, decodeMeta, decodeTokens } from "../../lib/trade/testing";
import { markup } from "../../lib/ui/testing";
import { FundsLine } from "./FundsLine";

const META = decodeMeta(META_EXAMPLE);
const UNREAD = decodeMeta(META_UNRESOLVED_EXAMPLE);
const NO_SENDER = { ...META, capabilities: { ...META.capabilities, sender: false } };
const [SOL, USDC] = decodeTokens(TOKENS_EXAMPLE) as [TokenInfo, TokenInfo];
const OFFER = decodeBook(QUOTE_BOOK_EXAMPLE).offers[0] as Offer; // 1 SOL → USDC, fees 5,600 lamports

/** USDC → SOL for 150 USDC, with the same SOL fee lines. */
const USDC_TO_SOL: Offer = {
  ...OFFER,
  sell: { mint: USDC.mint, raw: 150_000_000n as Raw },
  out: { mint: SOL.mint, raw: 990_000_000n as Raw },
};

const RESERVE = 10_000_000n;
const ATA = 2_039_280n;
const TIP = 10_000n;

/** The lines the server's quote fees emit for SOL → USDC with Sender on: tip and output ATA rent. */
const QUOTED: Offer = {
  ...OFFER,
  fees: [
    ...OFFER.fees,
    tipFee(TIP_MIN_LAMPORTS, "CONSTRUCTED-EXAMPLE-tip-account", "estimated"),
    accountRent(ATA as Lamports, true, "wallet", "estimated"),
  ],
};

describe("fundsNeeded", () => {
  it.each<[string, Offer, TokenInfo, typeof META, bigint, bigint]>([
    // 1 SOL + 5,000 base + 600 priority + output ATA + wSOL ATA + reserve (no Sender tip).
    ["SOL → USDC", OFFER, USDC, NO_SENDER, 1_000_000_000n + 5_600n + ATA + ATA + RESERVE, 0n],
    [
      "SOL → USDC, Sender tip bound",
      OFFER,
      USDC,
      META,
      1_000_000_000n + 5_600n + 2n * ATA + TIP + RESERVE,
      0n,
    ],
    // The quote already carries the tip and the output ATA rent: neither is counted twice.
    [
      "SOL → USDC, tip and rent quoted",
      QUOTED,
      USDC,
      META,
      1_000_000_000n + 5_600n + TIP_MIN_LAMPORTS + ATA + ATA + RESERVE,
      0n,
    ],
    // Buying SOL: no output ATA, the wSOL ATA, and the token amount.
    ["USDC → SOL", USDC_TO_SOL, SOL, NO_SENDER, 5_600n + ATA + RESERVE, 150_000_000n],
  ])("%s", (_, offer, buy, meta, sol, token) => {
    expect(fundsNeeded(offer, buy, meta)).toMatchObject({ known: true, sol, token });
  });

  it("is unknown, never a guess, without meta or before rent is read", () => {
    expect(fundsNeeded(OFFER, USDC, null)).toEqual({ known: false, why: "Waiting for the server" });
    expect(fundsNeeded(OFFER, USDC, UNREAD)).toEqual({
      known: false,
      why: "Account rent not read yet",
    });
  });
});

describe("fundsCheck", () => {
  const needed = 1_000_000_000n + 5_600n + 2n * ATA + RESERVE;
  it.each<[string, bigint, boolean]>([
    ["exactly enough", needed, true],
    ["one lamport short", needed - 1n, false],
  ])("%s", (_, lamports, ok) => {
    const check = fundsCheck(OFFER, USDC, NO_SENDER, {
      solLamports: lamports as Lamports,
      sellToken: null,
    });
    expect(check?.ok).toBe(ok);
  });

  it("is null without balances (the server still refuses an unfunded order)", () => {
    expect(fundsCheck(OFFER, USDC, META, null)).toBeNull();
  });
});

describe("FundsLine", () => {
  it("shows SOL needed as an upper bound, and the token when selling a token", () => {
    const sol = markup(<FundsLine offer={OFFER} sell={SOL} buy={USDC} meta={NO_SENDER} />);
    expect(sol).toContain(`value="${1_000_000_000n + 5_600n + 2n * ATA + RESERVE}"`);
    expect(sol).toContain("≤");
    const usdc = markup(<FundsLine offer={USDC_TO_SOL} sell={USDC} buy={SOL} meta={NO_SENDER} />);
    expect(usdc).toContain('value="150000000"');
  });

  it("shows — with the reason when unknown", () => {
    expect(markup(<FundsLine offer={OFFER} sell={SOL} buy={USDC} meta={UNREAD} />)).toContain(
      'title="Account rent not read yet"',
    );
  });
});
