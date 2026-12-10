/**
 * Every refusal in tx/ is an ApiError from the one catalogue, with a machine-readable
 * `reason` in its detail: the orders service passes it on unchanged, and the attack tests
 * assert on code and reason. Nothing here carries provider or RPC text.
 */
import { ApiError, type ErrorDetail } from "@upb/core/model/errors";

export type RefusalCode =
  | "policy_refused"
  | "simulation_failed"
  | "simulation_unavailable"
  | "offer_unavailable"
  | "message_mismatch"
  | "signature_invalid";

const MESSAGES: Record<RefusalCode, string> = {
  policy_refused: "The transaction failed a policy check",
  simulation_failed: "The simulation refused the swap",
  simulation_unavailable: "Simulation is unavailable",
  offer_unavailable: "The offer is no longer available",
  message_mismatch: "The signed transaction differs from the one built",
  signature_invalid: "The signature is invalid",
};

export function refuse(code: RefusalCode, reason: string, detail: ErrorDetail = {}): ApiError {
  return new ApiError(code, MESSAGES[code], { ...detail, reason });
}

/** The reason of a tx refusal, or null for any other error. */
export function reasonOf(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const reason = error.detail?.["reason"];
  return typeof reason === "string" ? reason : null;
}
