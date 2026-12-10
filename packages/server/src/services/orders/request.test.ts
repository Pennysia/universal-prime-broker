import { encodeBase64 } from "@upb/core/contract/transaction";
import { mint } from "@upb/core/model/amount";
import { TOKEN_PROGRAM } from "@upb/solana/constants";
import { deriveAta } from "@upb/solana/tx/ata";
import type { Address } from "@upb/solana/types";
import { testKeypair } from "@upb/testkit/keys";
import { describe, expect, it } from "vitest";
import { BUILD_BODY, newOrderId, orderIdOf, SUBMIT_BODY, signedBytesOf } from "./request";

const USDC = mint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TAKER = testKeypair().wallet;
const QUOTE_ID = "q_AAECAwQFBgcICQoLDA0ODw";
const OFFER_ID = "jupiter:route-1";

/** A v0 single-signer transaction with the slot filled with `slot`. */
function tx(slot: number, length = 200): string {
  const bytes = new Uint8Array(length).fill(7);
  bytes[0] = 1;
  bytes.fill(slot, 1, 65);
  bytes[65] = 0x80;
  bytes[66] = 1;
  return encodeBase64(bytes);
}

describe("build body", () => {
  it("reads quote id, offer id and an on-curve taker", () => {
    const parsed = BUILD_BODY.parse({ quoteId: QUOTE_ID, offerId: OFFER_ID, taker: TAKER });
    expect(parsed).toEqual({
      ok: true,
      value: { quoteId: QUOTE_ID, offerId: OFFER_ID, taker: TAKER },
    });
  });

  it("refuses an off-curve taker (a program-derived address cannot sign)", async () => {
    const ata = await deriveAta(TAKER as string as Address, USDC, TOKEN_PROGRAM);
    const parsed = BUILD_BODY.parse({ quoteId: QUOTE_ID, offerId: OFFER_ID, taker: ata });
    expect(parsed.ok).toBe(false);
  });

  const valid = { quoteId: QUOTE_ID, offerId: OFFER_ID, taker: TAKER };
  it.each([
    ["a short quote id", { ...valid, quoteId: "q_short" }],
    ["a quote id with other characters", { ...valid, quoteId: "q_AAECAwQFBgcICQoLDA0O/w" }],
    ["a quote id that is not text", { ...valid, quoteId: 42 }],
    ["an offer id that is not text", { ...valid, offerId: 7 }],
    ["an offer id over 128 characters", { ...valid, offerId: `jupiter:${"a".repeat(121)}` }],
    ["a taker that is not an address", { ...valid, taker: "not-an-address" }],
    ["a missing taker", { quoteId: QUOTE_ID, offerId: OFFER_ID }],
    ["an extra field", { ...valid, amount: "1" }],
    ["no body", null],
  ])("refuses %s", (_name, body) => {
    expect(BUILD_BODY.parse(body).ok).toBe(false);
  });
});

describe("submit body", () => {
  it("reads a signed single-signer v0 transaction", () => {
    const parsed = SUBMIT_BODY.parse({ signedTransaction: tx(9) });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(signedBytesOf(parsed.value)[1]).toBe(9);
  });

  it.each([
    ["an empty signature slot", { signedTransaction: tx(0) }],
    ["two signature slots", { signedTransaction: tx(9).replace(/^AQ/, "Ag") }],
    ["non-canonical base64", { signedTransaction: `${tx(9)}=` }],
    ["more than one packet", { signedTransaction: tx(9, 1_233) }],
    ["an extra field", { signedTransaction: tx(9), wallet: TAKER }],
    ["text that is not base64", { signedTransaction: "!!" }],
  ])("refuses %s", (_name, body) => {
    expect(SUBMIT_BODY.parse(body).ok).toBe(false);
  });
});

describe("order ids", () => {
  it("are o_ and 22 base64url characters from 16 random bytes", () => {
    const id = newOrderId((n) => new Uint8Array(n).fill(0xfb));
    expect(id).toMatch(/^o_[A-Za-z0-9_-]{22}$/);
    expect(orderIdOf(id)).toBe(id);
  });

  it("refuse a random source that gives the wrong length", () => {
    expect(() => newOrderId(() => new Uint8Array(8))).toThrow(RangeError);
  });

  it.each([[undefined], [""], ["short"], ["has/slash-0123456789"], ["x".repeat(65)]])(
    "read %j as no id",
    (param) => {
      expect(orderIdOf(param)).toBeNull();
    },
  );
});
