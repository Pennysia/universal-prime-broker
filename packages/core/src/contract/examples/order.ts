/**
 * CONSTRUCTED-EXAMPLE payloads: hand-made wire JSON for tests only. The rules test refuses any
 * import of an example from a non-test file (other examples included, so each file stands
 * alone), and the smoke test looks for the sentinel in production bundles; it sits in string
 * values so it survives minification.
 */
import { base58Encode } from "../../model/base58";
import { encodeBase64 } from "../transaction";

const SENTINEL = "CONSTRUCTED-EXAMPLE";
const SOL = "So11111111111111111111111111111111111111112";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** On the curve (the system program id), so it is accepted as a taker. Never signs. */
const WALLET = "11111111111111111111111111111111";
const SIGNATURE = base58Encode(new Uint8Array(64).fill(9));
const T0 = 1_765_400_000_000;

/** A v0 single-signer transaction shape; the slot holds `slot` in every byte. */
function transaction(slot: number): string {
  const bytes = new Uint8Array(420).fill(0x2a);
  bytes[0] = 1;
  bytes.fill(slot, 1, 65);
  bytes[65] = 0x80;
  bytes[66] = 1;
  return encodeBase64(bytes);
}

const ORDER_ID = `${SENTINEL}-order-1`;
const OFFER_ID = `jupiter:${SENTINEL}-route`;

const terms = {
  sell: { mint: SOL, raw: "1000000000" },
  minOut: { mint: USDC, raw: "149130600" },
  expectedOut: { mint: USDC, raw: "149875000" },
  fees: [
    {
      kind: "base",
      amount: { mint: SOL, raw: "5000" },
      basis: "exact",
      payer: "wallet",
      recoverable: false,
      to: null,
    },
  ],
};

const checks = [
  { id: "built_by_us", ok: true, detail: "message composed by the server", amounts: [] },
  {
    id: "output_guard",
    ok: true,
    detail: "Lighthouse: output must rise by at least",
    amounts: [{ label: "At least", amount: { mint: USDC, raw: "149130600" } }],
  },
  {
    id: "simulated_delivery",
    ok: true,
    detail: "Simulated delivery of these bytes",
    amounts: [
      { label: "Delivered", amount: { mint: USDC, raw: "149875000" } },
      { label: "Minimum", amount: { mint: USDC, raw: "149130600" } },
    ],
  },
  {
    id: "sol_spend",
    ok: true,
    detail: "SOL spent within its bound",
    amounts: [
      { label: "Spent", amount: { mint: SOL, raw: "1002039280" } },
      { label: "At most", amount: { mint: SOL, raw: "1002100000" } },
    ],
  },
];

export const BUILD_REQUEST_EXAMPLE = {
  quoteId: `${SENTINEL}-quote-1`,
  offerId: OFFER_ID,
  taker: WALLET,
};

export const BUILD_TICKET_EXAMPLE = {
  orderId: ORDER_ID,
  transaction: transaction(0),
  offerId: OFFER_ID,
  provider: "jupiter",
  terms,
  checks,
  expiresAt: T0 + 45_000,
  lastValidBlockHeight: "360000150",
};

export const SUBMIT_REQUEST_EXAMPLE = { signedTransaction: transaction(0x5c) };

export const ORDER_VIEW_EXAMPLE = {
  orderId: ORDER_ID,
  state: "submitted",
  taker: WALLET,
  provider: "jupiter",
  offerId: OFFER_ID,
  terms,
  checks,
  signature: SIGNATURE,
  failure: null,
  createdAt: T0,
  submittedAt: T0 + 20_000,
  settledAt: null,
  expiresAt: T0 + 45_000,
  receipt: null,
};

export const ERROR_EXAMPLE = {
  error: { code: "quote_expired", message: "Quote expired.", detail: { example: SENTINEL } },
};
