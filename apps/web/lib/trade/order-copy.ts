/**
 * The order flow's words: a label per server check, the step list, and one line per failure
 * naming the step and whether anything was sent (founder copy).
 */
import type { CheckId, OrderSettlement } from "@upb/core/model/order";
import { errorCopy } from "../ui/errors";
import { walletErrorLine } from "../wallet/copy";
import type { OrderEvent, OrderFailure } from "./run-order";

export function checkLabel(id: CheckId): string {
  switch (id) {
    case "built_by_us":
      return "Built by us";
    case "grammar":
      return "Instruction grammar";
    case "swap_allowed":
      return "Swap instruction allowed";
    case "output_guard":
      return "Minimum-out guard";
    case "input_guard":
      return "Maximum-in guard";
    case "simulated_delivery":
      return "Simulated delivery ≥ minimum";
    case "delivery_in_guard":
      return "Delivery inside the guard";
    case "no_approvals":
      return "No approvals";
    case "other_accounts_unchanged":
      return "No other account touched";
    case "sol_spend":
      return "SOL spend";
  }
}

export type StepId = "build" | "sign" | "submit" | "confirm";
export type StepStatus = "done" | "active" | "failed" | "waiting";

export const STEPS: readonly { id: StepId; label: string }[] = [
  { id: "build", label: "Build" },
  { id: "sign", label: "Sign" },
  { id: "submit", label: "Submit" },
  { id: "confirm", label: "Confirm" },
];

const ORDER: Record<StepId, number> = { build: 0, sign: 1, submit: 2, confirm: 3 };

function activeStep(event: OrderEvent): StepId | null {
  switch (event.phase) {
    case "building":
      return "build";
    case "review":
    case "signing":
      return "sign";
    case "submitting":
      return "submit";
    case "confirming":
      return "confirm";
    case "failed":
      return event.failure.step;
    case "done":
      return null;
  }
}

/** Each step's status for this event. */
export function stepStatus(event: OrderEvent, step: StepId): StepStatus {
  const active = activeStep(event);
  if (active === null) return "done";
  if (ORDER[step] < ORDER[active]) return "done";
  if (step !== active) return "waiting";
  return event.phase === "failed" ? "failed" : "active";
}

const lower = (line: string) => line.charAt(0).toLowerCase() + line.slice(1);

/** One line: which step failed and whether anything was sent. */
export function failureLine(failure: OrderFailure): string {
  switch (failure.kind) {
    case "wallet":
      return `Not sent: ${lower(walletErrorLine(failure.code))}`;
    case "api":
      if (failure.step === "confirm")
        return `Unknown if landed: ${lower(errorCopy(failure.code, "read").line)}`;
      return errorCopy(failure.code, failure.step).line;
    case "order":
      switch (failure.reason) {
        case "refused_before_send":
          return "Not sent: our re-check refused the signed transaction.";
        case "min_not_met":
          return "Sent, not filled: the guard stopped a fill below the minimum.";
        case "insufficient_funds":
          return "Sent, failed: insufficient funds.";
        case "chain_error":
          return "Sent, failed on chain.";
        case "send_refused":
          return "Not landed: the network refused the transaction.";
        case "escrow_cancelled":
          return "Escrow closed without a fill: input tokens were refunded.";
        case "expired":
          return "Not landed before the blockhash expired.";
      }
  }
}

/** Human-readable status line for an async on-chain escrow order; null for atomic swaps. */
export function escrowStatusLine(settlement: OrderSettlement | undefined): string | null {
  if (settlement?.kind !== "escrow") return null;
  switch (settlement.phase) {
    case "awaiting_fill":
      return "Escrowed on chain — awaiting resolver fill.";
    case "expired_in_escrow":
      return "Auction window passed — funds remain safe in on-chain escrow until filled or cancelled.";
    case "filled":
      return "Filled on chain by a resolver.";
    case "cancelled":
      return "Escrow closed without a fill.";
    case undefined:
      return "Async intent order — input locks in on-chain escrow for resolver fill.";
  }
}

/** A failure a fresh quote and build can fix with one click. */
export function canRebuild(failure: OrderFailure): boolean {
  switch (failure.kind) {
    case "wallet":
      return failure.code === "expired" || failure.code === "timeout";
    case "api":
      return (
        failure.code === "quote_expired" ||
        failure.code === "offer_unavailable" ||
        failure.code === "order_expired"
      );
    case "order":
      return failure.reason === "expired" || failure.reason === "escrow_cancelled";
  }
}
