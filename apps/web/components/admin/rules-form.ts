/**
 * Pure form state, dirty-diff computation, and client-side fail-closed validation for RulesPanel.
 * Mirrors packages/core/src/contract/admin.ts constraints so operators get instant feedback.
 */
import {
  ADMIN_MAX_BANNER_LENGTH,
  ADMIN_MAX_PERPS_LEVERAGE,
  ADMIN_MAX_PROTOCOL_FEE_BPS,
  ADMIN_MAX_SLIPPAGE_BPS,
  ADMIN_MAX_USD_CAP,
  type AdminPatch,
  type AdminPolicyField,
  type AdminPolicyRules,
} from "@upb/core/contract/admin";

const POS_LAMPORTS_RE = /^[1-9]\d{0,23}$/;

export interface RulesDraft {
  readonly maxProtocolFeePct: string;
  readonly maxSlippagePct: string;
  readonly verifiedTokensOnlyDefault: boolean;
  readonly maxOrderUsd: string;
  readonly walletDailyUsd: string;
  readonly perpsEnabled: boolean;
  readonly perpsMaxLeverage: string;
  readonly perpsMaxNotionalUsd: string;
  readonly perpsAllowedVenues: readonly string[];
  readonly gaslessEnabled: boolean;
  readonly privySponsorEnabled: boolean;
  readonly koraMaxLamports: string;
  readonly koraDailyLamports: string;
  readonly koraPerWalletDailyLamports: string;
  readonly maintenanceBanner: string;
}

export type RulesFieldErrors = Partial<Record<AdminPolicyField, string>>;

export function bpsToPercentString(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? pct.toFixed(2) : pct.toFixed(2).replace(/0$/, "");
}

export function rulesToDraft(rules: AdminPolicyRules): RulesDraft {
  return {
    maxProtocolFeePct: bpsToPercentString(rules.maxProtocolFeeBps),
    maxSlippagePct: bpsToPercentString(rules.maxSlippageBps),
    verifiedTokensOnlyDefault: rules.verifiedTokensOnlyDefault,
    maxOrderUsd: rules.maxOrderUsd === null ? "" : String(rules.maxOrderUsd),
    walletDailyUsd: rules.walletDailyUsd === null ? "" : String(rules.walletDailyUsd),
    perpsEnabled: rules.perpsEnabled,
    perpsMaxLeverage: rules.perpsMaxLeverage === null ? "" : String(rules.perpsMaxLeverage),
    perpsMaxNotionalUsd:
      rules.perpsMaxNotionalUsd === null ? "" : String(rules.perpsMaxNotionalUsd),
    perpsAllowedVenues: [...rules.perpsAllowedVenues],
    gaslessEnabled: rules.gaslessEnabled,
    privySponsorEnabled: rules.privySponsorEnabled,
    koraMaxLamports: rules.koraMaxLamports ?? "",
    koraDailyLamports: rules.koraDailyLamports ?? "",
    koraPerWalletDailyLamports: rules.koraPerWalletDailyLamports ?? "",
    maintenanceBanner: rules.maintenanceBanner ?? "",
  };
}

function parseDigits(digits: string): number {
  let acc = 0;
  for (let i = 0; i < digits.length; i += 1) {
    acc = acc * 10 + (digits.charCodeAt(i) - 48);
  }
  return acc;
}

function parseUnsignedDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  if (wholePart.length > 15) return null;
  const whole = parseDigits(wholePart);
  if (fracPart === "") return whole;
  const scale = 10 ** fracPart.length;
  return whole + parseDigits(fracPart) / scale;
}

function parsePercentToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  return parseDigits(wholePart) * 100 + parseDigits(fracPart.padEnd(2, "0"));
}

function parseOptionalPositiveUsd(raw: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  const num = parseUnsignedDecimal(trimmed);
  if (num === null || !Number.isFinite(num) || num <= 0 || num > ADMIN_MAX_USD_CAP) {
    return { ok: false };
  }
  return { ok: true, value: num };
}

function parseOptionalLamports(raw: string): { ok: true; value: string | null } | { ok: false } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!POS_LAMPORTS_RE.test(trimmed)) return { ok: false };
  return { ok: true, value: trimmed };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((item, idx) => item === sb[idx]);
}

export interface RulesValidationResult {
  readonly errors: RulesFieldErrors;
  readonly patch: AdminPatch;
  readonly dirtyFields: readonly AdminPolicyField[];
}

export function validateAndDiffRules(
  draft: RulesDraft,
  current: AdminPolicyRules,
): RulesValidationResult {
  const errors: RulesFieldErrors = {};
  const patch: AdminPatch = {};

  const feeBps = parsePercentToBps(draft.maxProtocolFeePct);
  if (feeBps === null || feeBps < 0 || feeBps > ADMIN_MAX_PROTOCOL_FEE_BPS) {
    errors.maxProtocolFeeBps = `Enter 0.00% to 1.00% (hard cap: ${ADMIN_MAX_PROTOCOL_FEE_BPS} bps).`;
  } else if (feeBps !== current.maxProtocolFeeBps) {
    patch.maxProtocolFeeBps = feeBps;
  }

  const slipBps = parsePercentToBps(draft.maxSlippagePct);
  if (slipBps === null || slipBps < 1 || slipBps > ADMIN_MAX_SLIPPAGE_BPS) {
    errors.maxSlippageBps = `Enter 0.01% to 10.00% (1–${ADMIN_MAX_SLIPPAGE_BPS} bps).`;
  } else if (slipBps !== current.maxSlippageBps) {
    patch.maxSlippageBps = slipBps;
  }

  if (draft.verifiedTokensOnlyDefault !== current.verifiedTokensOnlyDefault) {
    patch.verifiedTokensOnlyDefault = draft.verifiedTokensOnlyDefault;
  }

  const maxOrder = parseOptionalPositiveUsd(draft.maxOrderUsd);
  if (!maxOrder.ok) {
    errors.maxOrderUsd = "Enter a positive USD amount (<= 1,000,000,000) or leave blank.";
  } else if (maxOrder.value !== current.maxOrderUsd) {
    patch.maxOrderUsd = maxOrder.value;
  }

  const dailyCap = parseOptionalPositiveUsd(draft.walletDailyUsd);
  if (!dailyCap.ok) {
    errors.walletDailyUsd = "Enter a positive USD amount (<= 1,000,000,000) or leave blank.";
  } else if (dailyCap.value !== current.walletDailyUsd) {
    patch.walletDailyUsd = dailyCap.value;
  }

  if (draft.perpsEnabled !== current.perpsEnabled) patch.perpsEnabled = draft.perpsEnabled;

  const levTrim = draft.perpsMaxLeverage.trim();
  if (levTrim === "") {
    if (current.perpsMaxLeverage !== null) patch.perpsMaxLeverage = null;
  } else {
    const lev = parseUnsignedDecimal(levTrim);
    if (lev === null || !Number.isFinite(lev) || lev < 1 || lev > ADMIN_MAX_PERPS_LEVERAGE) {
      errors.perpsMaxLeverage = `Enter 1 to ${ADMIN_MAX_PERPS_LEVERAGE}x or leave blank.`;
    } else if (lev !== current.perpsMaxLeverage) {
      patch.perpsMaxLeverage = lev;
    }
  }

  const perpsNotional = parseOptionalPositiveUsd(draft.perpsMaxNotionalUsd);
  if (!perpsNotional.ok) {
    errors.perpsMaxNotionalUsd = "Enter a positive USD amount (<= 1,000,000,000) or leave blank.";
  } else if (perpsNotional.value !== current.perpsMaxNotionalUsd) {
    patch.perpsMaxNotionalUsd = perpsNotional.value;
  }

  if (!sameList(draft.perpsAllowedVenues, current.perpsAllowedVenues)) {
    patch.perpsAllowedVenues = [...draft.perpsAllowedVenues];
  }

  if (draft.gaslessEnabled !== current.gaslessEnabled) patch.gaslessEnabled = draft.gaslessEnabled;
  if (draft.privySponsorEnabled !== current.privySponsorEnabled) {
    patch.privySponsorEnabled = draft.privySponsorEnabled;
  }

  const koraMax = parseOptionalLamports(draft.koraMaxLamports);
  if (!koraMax.ok) {
    errors.koraMaxLamports = "Positive integer lamports only (or blank).";
  } else if (koraMax.value !== current.koraMaxLamports) {
    patch.koraMaxLamports = koraMax.value;
  }

  const koraDaily = parseOptionalLamports(draft.koraDailyLamports);
  if (!koraDaily.ok) {
    errors.koraDailyLamports = "Positive integer lamports only (or blank).";
  } else if (koraDaily.value !== current.koraDailyLamports) {
    patch.koraDailyLamports = koraDaily.value;
  }

  const koraWallet = parseOptionalLamports(draft.koraPerWalletDailyLamports);
  if (!koraWallet.ok) {
    errors.koraPerWalletDailyLamports = "Positive integer lamports only (or blank).";
  } else if (koraWallet.value !== current.koraPerWalletDailyLamports) {
    patch.koraPerWalletDailyLamports = koraWallet.value;
  }

  const trimmedBanner = draft.maintenanceBanner.trim();
  if (trimmedBanner.length > ADMIN_MAX_BANNER_LENGTH) {
    errors.maintenanceBanner = `Max ${ADMIN_MAX_BANNER_LENGTH} characters (${trimmedBanner.length}).`;
  } else {
    const nextBanner = trimmedBanner === "" ? null : trimmedBanner;
    if (nextBanner !== current.maintenanceBanner) patch.maintenanceBanner = nextBanner;
  }

  const dirtyFields = Object.keys(patch) as AdminPolicyField[];
  return { errors, patch, dirtyFields };
}

export function formatRuleValue(field: AdminPolicyField, rules: AdminPolicyRules): string {
  switch (field) {
    case "maxProtocolFeeBps":
      return `${bpsToPercentString(rules.maxProtocolFeeBps)}% (${rules.maxProtocolFeeBps} bps)`;
    case "maxSlippageBps":
      return `${bpsToPercentString(rules.maxSlippageBps)}% (${rules.maxSlippageBps} bps)`;
    case "maxOrderUsd":
      return rules.maxOrderUsd === null ? "Uncapped" : `$${rules.maxOrderUsd.toLocaleString()}`;
    case "walletDailyUsd":
      return rules.walletDailyUsd === null
        ? "Uncapped"
        : `$${rules.walletDailyUsd.toLocaleString()}`;
    case "perpsMaxLeverage":
      return rules.perpsMaxLeverage === null ? "Uncapped" : `${rules.perpsMaxLeverage}x`;
    case "perpsMaxNotionalUsd":
      return rules.perpsMaxNotionalUsd === null
        ? "Uncapped"
        : `$${rules.perpsMaxNotionalUsd.toLocaleString()}`;
    case "ordersPaused":
      return rules.ordersPaused ? "Paused" : "Operational";
    case "perpsEnabled":
      return rules.perpsEnabled ? "Enabled" : "Disabled";
    case "gaslessEnabled":
      return rules.gaslessEnabled ? "Enabled" : "Disabled";
    case "privySponsorEnabled":
      return rules.privySponsorEnabled ? "Enabled" : "Disabled";
    case "verifiedTokensOnlyDefault":
      return rules.verifiedTokensOnlyDefault ? "Verified only" : "All tokens";
    case "pausedSources":
      return rules.pausedSources.length === 0 ? "None" : rules.pausedSources.join(", ");
    case "perpsAllowedVenues":
      return rules.perpsAllowedVenues.length === 0 ? "None" : rules.perpsAllowedVenues.join(", ");
    case "koraMaxLamports":
      return rules.koraMaxLamports === null ? "Unset" : `${rules.koraMaxLamports} lamports`;
    case "koraDailyLamports":
      return rules.koraDailyLamports === null ? "Unset" : `${rules.koraDailyLamports} lamports`;
    case "koraPerWalletDailyLamports":
      return rules.koraPerWalletDailyLamports === null
        ? "Unset"
        : `${rules.koraPerWalletDailyLamports} lamports`;
    case "maintenanceBanner":
      return rules.maintenanceBanner ?? "None";
  }
}
