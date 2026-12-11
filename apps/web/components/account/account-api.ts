/**
 * Wire types, validation, and sign-only API helpers for account UI components.
 * All token amounts stay bigint or canonical integer strings; zero float conversions.
 */
import { isOnCurve } from "@upb/core/contract/on-curve";
import { decodeBase64, encodeBase64 } from "@upb/core/contract/transaction";
import { parseDecimal } from "@upb/core/decimal";
import { isAddress, type TokenInfo, U64_MAX, unixMs, type Wallet } from "@upb/core/model/amount";
import { base58Decode } from "@upb/core/model/base58";
import type { ProviderId } from "@upb/core/model/offer";
import type { OrderState } from "@upb/core/model/order";
import { walletErrorLine } from "../../lib/wallet/copy";
import { type Signer, WalletError } from "../../lib/wallet/store";

export const SOL_DECIMALS = 9;
const SIGNATURE_OFFSET = 65;
const DECIMAL_INT = /^\d+$/;

export interface WithdrawSummaryWire {
  readonly wallet: string;
  readonly recipient: string;
  readonly mint: string;
  readonly amount: string;
  readonly decimals: number;
  readonly isNativeSol: boolean;
  readonly createRecipientAta: boolean;
  readonly estimatedFeeLamports: string;
  readonly recipientRentLamports: string;
}

export interface WithdrawBuildWire {
  readonly ticketId: string;
  readonly messageBase64: string;
  readonly transactionBase64: string;
  readonly expiresAt: number;
  readonly lastValidBlockHeight: string;
  readonly summary: WithdrawSummaryWire;
}

export interface WithdrawSubmitWire {
  readonly signature: string;
  readonly status: "submitted";
}

export interface OrderLegWire {
  readonly mint: string;
  readonly raw: string;
}

export interface PortfolioOrderWire {
  readonly orderId: string;
  readonly state: OrderState;
  readonly taker: string;
  readonly provider: ProviderId;
  readonly terms: {
    readonly sell: OrderLegWire;
    readonly minOut: OrderLegWire;
    readonly expectedOut: OrderLegWire;
  };
  readonly signature: string | null;
  readonly createdAt: number;
  readonly settledAt: number | null;
  readonly receipt: {
    readonly orderId: string;
    readonly row: {
      readonly buy?: {
        readonly mint: string;
        readonly raw: string;
        readonly symbol: string | null;
      };
      readonly landedNet?: string;
    };
  } | null;
}

export interface PortfolioOrdersPageWire {
  readonly wallet: string;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly hasMore: boolean;
  readonly orders: readonly PortfolioOrderWire[];
}

export interface DeliveryMetricsWire {
  readonly fillCount: number;
  readonly medianLandedVsQuotedBps: number | null;
  readonly p95LandedVsQuotedBps: number | null;
  readonly positiveSlippageRateBps: number | null;
  readonly beatQuoteRateBps: number | null;
  readonly positiveSlippageRate: number | null;
  readonly beatQuoteRate: number | null;
}

export interface DeliverySummaryWire {
  readonly global: DeliveryMetricsWire;
  readonly providers: Readonly<Record<string, DeliveryMetricsWire>>;
  readonly sinceMs: number | null;
}

export interface ParsedWithdrawForm {
  readonly wallet: Wallet;
  readonly recipient: string;
  readonly mint: string;
  readonly amountRaw: string;
  readonly token: TokenInfo;
}

export type ParseWithdrawResult =
  | { readonly ok: true; readonly value: ParsedWithdrawForm }
  | { readonly ok: false; readonly error: string };

/** Parses canonical non-negative integer strings to bigint; returns null if malformed. */
export function parseBigIntString(value: string | null | undefined): bigint | null {
  if (typeof value !== "string" || !DECIMAL_INT.test(value)) return null;
  return BigInt(value);
}

/** Validates recipient (on-curve Solana address != sender) and exact decimal amount via parseDecimal. */
export function parseWithdrawForm(input: {
  readonly wallet: Wallet | null;
  readonly recipient: string;
  readonly amountText: string;
  readonly token: TokenInfo | null;
}): ParseWithdrawResult {
  if (input.wallet === null) return { ok: false, error: "Connect a Solana wallet first." };
  if (input.token === null) return { ok: false, error: "Select a token to withdraw." };
  const recipient = input.recipient.trim();
  if (!isAddress(recipient)) {
    return { ok: false, error: "Enter a valid Solana recipient address." };
  }
  const bytes = base58Decode(recipient);
  if (bytes === null || bytes.length !== 32 || !isOnCurve(bytes)) {
    return { ok: false, error: "Recipient must be a standard wallet address (not a PDA)." };
  }
  if (recipient === input.wallet) {
    return { ok: false, error: "Recipient must be different from your connected wallet." };
  }
  const parsed = parseDecimal(input.amountText.trim(), input.token.decimals, "refuse");
  if (!parsed.ok) {
    return {
      ok: false,
      error:
        parsed.reason === "precision"
          ? `${input.token.symbol} supports at most ${input.token.decimals} decimal places.`
          : "Enter a valid positive amount.",
    };
  }
  if (parsed.value <= 0n) return { ok: false, error: "Amount must be greater than zero." };
  if (parsed.value > U64_MAX) return { ok: false, error: "Amount exceeds maximum token units." };
  return {
    ok: true,
    value: {
      wallet: input.wallet,
      recipient,
      mint: input.token.mint,
      amountRaw: parsed.value.toString(),
      token: input.token,
    },
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Verifies wire build ticket against expected intent and returns unsigned transaction bytes. */
export function verifyWithdrawTicket(
  ticket: WithdrawBuildWire,
  expected: ParsedWithdrawForm,
): Uint8Array | null {
  const s = ticket.summary;
  if (
    s.wallet !== expected.wallet ||
    s.recipient !== expected.recipient ||
    s.mint !== expected.mint ||
    s.amount !== expected.amountRaw
  ) {
    return null;
  }
  if (
    parseBigIntString(s.amount) === null ||
    parseBigIntString(s.estimatedFeeLamports) === null ||
    parseBigIntString(s.recipientRentLamports) === null
  ) {
    return null;
  }
  const unsigned = decodeBase64(ticket.transactionBase64);
  const message = decodeBase64(ticket.messageBase64);
  if (unsigned === null || message === null || unsigned.length <= SIGNATURE_OFFSET) return null;
  if (unsigned[0] !== 1) return null;
  if (!bytesEqual(unsigned.subarray(SIGNATURE_OFFSET), message)) return null;
  return unsigned;
}

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    if (typeof body.error?.message === "string" && body.error.message.length > 0) {
      return body.error.message;
    }
  } catch {
    // Non-JSON error body: fall back to generic line.
  }
  return fallback;
}

/** Calls POST /api/v1/withdraw/build and checks the returned unsigned bytes against form intent. */
export async function buildWithdraw(
  form: ParsedWithdrawForm,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<{ readonly ticket: WithdrawBuildWire; readonly unsignedBytes: Uint8Array }> {
  const res = await fetchFn("/api/v1/withdraw/build", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      wallet: form.wallet,
      recipient: form.recipient,
      mint: form.mint,
      amount: form.amountRaw,
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!res.ok) {
    throw new Error(await readApiError(res, "Could not build withdrawal transaction."));
  }
  const ticket = (await res.json()) as WithdrawBuildWire;
  const unsignedBytes = verifyWithdrawTicket(ticket, form);
  if (unsignedBytes === null) {
    throw new Error("Server returned a withdrawal ticket that does not match your request.");
  }
  return { ticket, unsignedBytes };
}

/** Sign-only execution: asks wallet to sign exact bytes, then submits to /api/v1/withdraw/submit. */
export async function signAndSubmitWithdraw(
  input: {
    readonly ticket: WithdrawBuildWire;
    readonly unsignedBytes: Uint8Array;
    readonly signer: Signer;
  },
  fetchFn: typeof fetch = (url, init) => fetch(url, init),
  signal?: AbortSignal,
): Promise<WithdrawSubmitWire> {
  let signedBytes: Uint8Array;
  try {
    signedBytes = await input.signer.signTransaction(
      input.unsignedBytes,
      unixMs(input.ticket.expiresAt),
    );
  } catch (err) {
    const code = err instanceof WalletError ? err.code : "failed";
    throw new Error(walletErrorLine(code));
  }
  const res = await fetchFn("/api/v1/withdraw/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ticketId: input.ticket.ticketId,
      signedTransaction: encodeBase64(signedBytes),
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!res.ok) {
    throw new Error(await readApiError(res, "Could not submit signed withdrawal."));
  }
  return (await res.json()) as WithdrawSubmitWire;
}
