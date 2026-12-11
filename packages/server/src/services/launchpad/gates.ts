/**
 * Pure deterministic safety gate evaluator for newly discovered Solana tokens.
 * Every check fails closed: missing authority status, uninspected Token-2022 extensions,
 * missing liquidity, or missing holder concentration never silently pass.
 */
import type { Mint } from "@upb/core/model/amount";

export type GateFlag =
  | "mint_authority_active"
  | "mint_authority_unknown"
  | "freeze_authority_active"
  | "freeze_authority_unknown"
  | "token2022_transfer_hook"
  | "token2022_permanent_delegate"
  | "token2022_pausable"
  | "token2022_high_transfer_fee"
  | "token2022_extensions_unknown"
  | "low_liquidity"
  | "liquidity_unknown"
  | "high_holder_concentration"
  | "holder_concentration_unknown"
  | "advisory_blocked"
  | "advisory_caution";

export type TokenGateGrade = "pass" | "caution" | "reject";

export type AdvisoryStatus = "none" | "caution" | "compromised" | "blocked";

export interface Token2022ExtensionInfo {
  readonly transferHook: boolean;
  readonly permanentDelegate: boolean;
  readonly pausable: boolean;
  /** Transfer fee in basis points (0..10000); null if unknown/not configured. */
  readonly transferFeeBps: number | null;
}

export interface LaunchpadTokenCandidate {
  readonly mint: Mint;
  readonly symbol: string;
  readonly name: string;
  readonly program: "spl-token" | "token-2022" | "unknown";
  /** null = revoked (safe); string = active authority (reject); undefined = unknown (fail closed). */
  readonly mintAuthority: string | null | undefined;
  /** null = revoked (safe); string = active authority (reject); undefined = unknown (fail closed). */
  readonly freezeAuthority: string | null | undefined;
  /** Required for token-2022 mints; null/undefined on token-2022 fails closed. */
  readonly extensions: Token2022ExtensionInfo | null | undefined;
  /** Pool liquidity in USD; null = unknown (fail closed). */
  readonly liquidityUsd: number | null;
  /** Share held by the top 10 wallets (0..100); null = unknown (fail closed). */
  readonly top10HoldersPct: number | null;
  /** Optional external registry advisory status. */
  readonly advisoryStatus?: AdvisoryStatus | null;
}

export interface TokenGateThresholds {
  readonly minLiquidityUsd: number;
  readonly maxTop10HoldersPct: number;
  readonly maxTransferFeeBps: number;
}

export interface TokenGateEvaluation {
  readonly passed: boolean;
  readonly grade: TokenGateGrade;
  readonly flags: readonly GateFlag[];
  readonly reasons: readonly string[];
}

export const DEFAULT_TOKEN_GATE_THRESHOLDS: TokenGateThresholds = {
  minLiquidityUsd: 10_000,
  maxTop10HoldersPct: 50,
  maxTransferFeeBps: 500,
};

const REJECT_FLAGS: ReadonlySet<GateFlag> = new Set([
  "mint_authority_active",
  "mint_authority_unknown",
  "freeze_authority_active",
  "freeze_authority_unknown",
  "token2022_transfer_hook",
  "token2022_permanent_delegate",
  "token2022_pausable",
  "token2022_high_transfer_fee",
  "token2022_extensions_unknown",
  "low_liquidity",
  "high_holder_concentration",
  "advisory_blocked",
]);

function checkAuthorities(
  candidate: LaunchpadTokenCandidate,
  flags: GateFlag[],
  reasons: string[],
): void {
  if (candidate.mintAuthority === undefined) {
    flags.push("mint_authority_unknown");
    reasons.push("Mint authority status is unknown");
  } else if (candidate.mintAuthority !== null) {
    flags.push("mint_authority_active");
    reasons.push("Mint authority is not revoked");
  }

  if (candidate.freezeAuthority === undefined) {
    flags.push("freeze_authority_unknown");
    reasons.push("Freeze authority status is unknown");
  } else if (candidate.freezeAuthority !== null) {
    flags.push("freeze_authority_active");
    reasons.push("Freeze authority is not revoked");
  }
}

function checkToken2022Extensions(
  candidate: LaunchpadTokenCandidate,
  maxTransferFeeBps: number,
  flags: GateFlag[],
  reasons: string[],
): void {
  if (candidate.program === "spl-token") return;
  if (candidate.program === "unknown" || candidate.extensions == null) {
    flags.push("token2022_extensions_unknown");
    reasons.push("Token program or Token-2022 extensions could not be verified");
    return;
  }
  const ext = candidate.extensions;
  if (ext.transferHook) {
    flags.push("token2022_transfer_hook");
    reasons.push("Token-2022 TransferHook extension is enabled");
  }
  if (ext.permanentDelegate) {
    flags.push("token2022_permanent_delegate");
    reasons.push("Token-2022 PermanentDelegate extension is enabled");
  }
  if (ext.pausable) {
    flags.push("token2022_pausable");
    reasons.push("Token-2022 Pausable extension is enabled");
  }
  if (ext.transferFeeBps !== null) {
    if (!Number.isFinite(ext.transferFeeBps) || ext.transferFeeBps < 0) {
      flags.push("token2022_extensions_unknown");
      reasons.push("Token-2022 transfer fee could not be verified");
    } else if (ext.transferFeeBps > maxTransferFeeBps) {
      flags.push("token2022_high_transfer_fee");
      reasons.push(
        `Token-2022 transfer fee ${ext.transferFeeBps} bps exceeds ${maxTransferFeeBps} bps limit`,
      );
    }
  }
}

/**
 * Evaluates all safety gates for a launchpad token candidate.
 * - `"pass"` (`passed: true`): every check explicitly passed with no missing fields.
 * - `"caution"` (`passed: false`): no hard rejection, but liquidity/holder data is missing or caution advisory exists.
 * - `"reject"` (`passed: false`): one or more hard safety checks failed or critical authority/extension data is unknown.
 */
export function evaluateTokenGates(
  candidate: LaunchpadTokenCandidate,
  thresholds: Partial<TokenGateThresholds> = {},
): TokenGateEvaluation {
  const minLiquidityUsd =
    thresholds.minLiquidityUsd ?? DEFAULT_TOKEN_GATE_THRESHOLDS.minLiquidityUsd;
  const maxTop10HoldersPct =
    thresholds.maxTop10HoldersPct ?? DEFAULT_TOKEN_GATE_THRESHOLDS.maxTop10HoldersPct;
  const maxTransferFeeBps =
    thresholds.maxTransferFeeBps ?? DEFAULT_TOKEN_GATE_THRESHOLDS.maxTransferFeeBps;

  const flags: GateFlag[] = [];
  const reasons: string[] = [];

  checkAuthorities(candidate, flags, reasons);
  checkToken2022Extensions(candidate, maxTransferFeeBps, flags, reasons);

  if (candidate.liquidityUsd === null) {
    flags.push("liquidity_unknown");
    reasons.push("Pool liquidity is unknown");
  } else if (!Number.isFinite(candidate.liquidityUsd) || candidate.liquidityUsd < minLiquidityUsd) {
    flags.push("low_liquidity");
    reasons.push(
      `Liquidity $${Number.isFinite(candidate.liquidityUsd) ? candidate.liquidityUsd.toFixed(0) : "invalid"} is below $${minLiquidityUsd} minimum`,
    );
  }

  if (candidate.top10HoldersPct === null) {
    flags.push("holder_concentration_unknown");
    reasons.push("Top-10 holder concentration is unknown");
  } else if (
    !Number.isFinite(candidate.top10HoldersPct) ||
    candidate.top10HoldersPct < 0 ||
    candidate.top10HoldersPct > maxTop10HoldersPct
  ) {
    flags.push("high_holder_concentration");
    reasons.push(
      `Top-10 holder concentration ${Number.isFinite(candidate.top10HoldersPct) ? candidate.top10HoldersPct.toFixed(1) : "invalid"}% exceeds ${maxTop10HoldersPct}% ceiling`,
    );
  }

  if (candidate.advisoryStatus === "compromised" || candidate.advisoryStatus === "blocked") {
    flags.push("advisory_blocked");
    reasons.push(`External token advisory marked token as ${candidate.advisoryStatus}`);
  } else if (candidate.advisoryStatus === "caution") {
    flags.push("advisory_caution");
    reasons.push("External token advisory marked token with caution");
  }

  if (flags.some((f) => REJECT_FLAGS.has(f))) {
    return { passed: false, grade: "reject", flags, reasons };
  }
  if (flags.length > 0) {
    return { passed: false, grade: "caution", flags, reasons };
  }
  return { passed: true, grade: "pass", flags, reasons };
}
