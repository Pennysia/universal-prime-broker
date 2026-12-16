/**
 * Pure bigint/string display formatters, API error mappers, and safety-gate
 * breakdown builders for the Solana Perps and New-Token Launchpad UI screens.
 */
import { parseDecimal } from "@upb/core/decimal";
import { DASH, formatBps, formatScaled, formatUsd, MINUS } from "@upb/core/format";
import type { CentiBps, UsdE18 } from "@upb/core/model/amount";
import { perpSymbolToTokenSymbol } from "../account/perps-account-api";
import type {
  ApiErrorEnvelope,
  LaunchpadToken,
  PerpsPreviewError,
  PerpsVenueId,
  SafetyGateCheckItem,
} from "./types";

export const PERPS_VENUE_LABELS: Readonly<Record<PerpsVenueId, string>> = {
  pacifica: "Pacifica",
  phoenix: "Phoenix Perps",
  jupiter_perps: "Jupiter Perps",
  gmtrade: "GMTrade",
  bulk: "Bulk",
  bullet: "Bullet",
  imperial: "Imperial",
  velocity: "Velocity",
  hyperliquid: "Hyperliquid",
  orderly: "Orderly",
  lighter: "Lighter",
  aster: "Aster",
  backpack: "Backpack",
};

const PRIORITY_PERP_SYMBOLS = ["SOL", "BTC", "ETH", "JUP", "kBONK", "WIF", "PUMP", "HYPE"] as const;

export function sortPerpsSymbols(
  symbols: readonly string[],
  marketsBySymbol: Readonly<Record<string, readonly unknown[]>>,
): string[] {
  return [...symbols].sort((a, b) => {
    const ia = PRIORITY_PERP_SYMBOLS.indexOf(a as (typeof PRIORITY_PERP_SYMBOLS)[number]);
    const ib = PRIORITY_PERP_SYMBOLS.indexOf(b as (typeof PRIORITY_PERP_SYMBOLS)[number]);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return (
      (marketsBySymbol[b]?.length ?? 0) - (marketsBySymbol[a]?.length ?? 0) || a.localeCompare(b)
    );
  });
}

export function venueLabel(venue: PerpsVenueId): string {
  return PERPS_VENUE_LABELS[venue];
}

/** Deep link to `/t/<TOKEN>?leverage=<N>` when a perp symbol maps to a reviewed token. */
export function perpTokenTradeTarget(
  perpSymbol: string,
  leverage: number,
): { readonly tokenSymbol: string; readonly href: string } | null {
  const tokenSymbol = perpSymbolToTokenSymbol(perpSymbol);
  if (tokenSymbol === null) return null;
  return {
    tokenSymbol,
    href: `/t/${encodeURIComponent(tokenSymbol)}?leverage=${leverage}`,
  };
}

export function formatDecimalUsd(text: string | null | undefined): string {
  if (text === null || text === undefined) return DASH;
  const trimmed = text.trim();
  if (trimmed === "") return DASH;
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const parsed = parseDecimal(unsigned, 18, "truncate");
  if (!parsed.ok) return DASH;
  const signed = negative ? -parsed.value : parsed.value;
  return formatUsd(signed as UsdE18);
}

export function formatSignedDecimalUsd(text: string | null | undefined): string {
  if (text === null || text === undefined) return DASH;
  const trimmed = text.trim();
  if (trimmed === "") return DASH;
  const negative = trimmed.startsWith("-");
  const unsigned = negative
    ? trimmed.slice(1)
    : trimmed.startsWith("+")
      ? trimmed.slice(1)
      : trimmed;
  const parsed = parseDecimal(unsigned, 18, "truncate");
  if (!parsed.ok) return DASH;
  if (parsed.value === 0n) return "$0.00";
  const abs = formatUsd(parsed.value as UsdE18);
  return negative ? `${MINUS}${abs}` : `+${abs}`;
}

export function formatSavingsBps(bps: number | null | undefined): string | null {
  if (bps === null || bps === undefined || !Number.isFinite(bps) || bps <= 0) return null;
  const rounded = Math.round(bps * 10) / 10;
  if (rounded <= 0) return null;
  return `Best · saves ${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)} bps`;
}

export function formatBookPrice(price: number | null): string {
  if (price === null || !Number.isFinite(price)) return DASH;
  if (price >= 1_000)
    return `$${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (price >= 1) return `$${price.toFixed(price >= 100 ? 2 : 4)}`;
  return `$${price.toPrecision(4)}`;
}

export function formatBookSize(size: number): string {
  if (!Number.isFinite(size)) return DASH;
  if (size >= 1_000_000) return `${(size / 1_000_000).toFixed(2)}M`;
  if (size >= 1_000) return `${(size / 1_000).toFixed(2)}K`;
  if (size >= 10) return size.toFixed(2);
  return size.toFixed(3);
}

export function formatSpreadBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  return `${bps.toFixed(2)} bps`;
}

const COMPACT_BIGINT_UNITS: readonly (readonly [bigint, string])[] = [
  [10n ** 12n, "T"],
  [10n ** 9n, "B"],
  [10n ** 6n, "M"],
  [10n ** 3n, "K"],
];

const E18 = 10n ** 18n;

export function formatCompactDecimalUsd(text: string | null | undefined): string {
  if (text === null || text === undefined) return DASH;
  const trimmed = text.trim();
  if (trimmed === "") return DASH;
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const parsed = parseDecimal(unsigned, 18, "truncate");
  if (!parsed.ok) return DASH;
  const abs = parsed.value;
  const sign = negative && abs > 0n ? MINUS : "";
  for (const [unit, suffix] of COMPACT_BIGINT_UNITS) {
    const threshold = unit * E18;
    if (abs < threshold) continue;
    const scaled = (abs * 100n) / threshold;
    const digits = scaled >= 10_000n ? 0 : scaled >= 1_000n ? 1 : 2;
    const factor = digits === 0 ? 100n : digits === 1 ? 10n : 1n;
    const rounded = (scaled + factor / 2n) / factor;
    const formatted = formatScaled(rounded, digits, 4);
    return `${sign}$${formatted}${suffix}`;
  }
  return formatUsd((negative ? -abs : abs) as UsdE18);
}

export function formatFundingBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  if (Math.round(bps * 100) === 0) return "0.00 bps/h";
  const sign = bps > 0 ? "+" : MINUS;
  return `${sign}${Math.abs(bps).toFixed(2)} bps/h`;
}

export function formatTakerFeeBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  return formatBps(BigInt(Math.round(bps * 100)) as CentiBps);
}

export function formatImpactBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return DASH;
  return formatBps(BigInt(Math.round(bps * 100)) as CentiBps);
}

export function formatTop10Pct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return DASH;
  return `${pct.toFixed(1)}%`;
}

export function parsePerpsPreviewError(
  status: number,
  body: ApiErrorEnvelope | null,
): PerpsPreviewError {
  const err = body?.error;
  const code = err?.code ?? "unavailable";
  const detailReason = typeof err?.detail?.["reason"] === "string" ? err.detail["reason"] : null;
  const detailCode = typeof err?.detail?.["code"] === "string" ? err.detail["code"] : null;

  if (detailReason === "perps_disabled" || detailCode === "perps_disabled") {
    return {
      kind: "disabled",
      code: "perps_disabled",
      title: "Perpetuals previews are disabled",
      message:
        "PERPS_ENABLED is currently off on this server. Market quotes stay visible, while order previews remain blocked by policy.",
    };
  }
  if (code === "policy_refused") {
    return {
      kind: "guardrail",
      code: detailCode ?? "policy_refused",
      title: "Order blocked by guardrail",
      message: detailReason ?? err?.message ?? "Order parameters exceeded active safety limits.",
    };
  }
  if (code === "bad_request" || status === 400) {
    return {
      kind: "invalid",
      code: "bad_request",
      title: "Check order inputs",
      message: detailReason ?? err?.message ?? "Enter a valid positive USD collateral amount.",
    };
  }
  if (code === "not_found") {
    return {
      kind: "unavailable",
      code: "not_found",
      title: "Market not listed",
      message: "No enabled perps venue currently lists this symbol.",
    };
  }
  return {
    kind: "unavailable",
    code,
    title: "Preview unavailable",
    message: err?.message ?? "Perps venues could not be reached right now.",
  };
}

export function buildSafetyGateChecks(token: LaunchpadToken): readonly SafetyGateCheckItem[] {
  const flags = new Set(token.gates.flags);

  const mintCheck: SafetyGateCheckItem = flags.has("mint_authority_active")
    ? { id: "mint", label: "Mint authority", status: "reject", detail: "Active (can mint supply)" }
    : flags.has("mint_authority_unknown")
      ? { id: "mint", label: "Mint authority", status: "reject", detail: "Unknown (fail closed)" }
      : { id: "mint", label: "Mint authority", status: "pass", detail: "Revoked" };

  const freezeCheck: SafetyGateCheckItem = flags.has("freeze_authority_active")
    ? { id: "freeze", label: "Freeze authority", status: "reject", detail: "Active (can freeze)" }
    : flags.has("freeze_authority_unknown")
      ? {
          id: "freeze",
          label: "Freeze authority",
          status: "reject",
          detail: "Unknown (fail closed)",
        }
      : { id: "freeze", label: "Freeze authority", status: "pass", detail: "Revoked" };

  const extFlags: string[] = [];
  if (flags.has("token2022_transfer_hook")) extFlags.push("TransferHook");
  if (flags.has("token2022_permanent_delegate")) extFlags.push("PermanentDelegate");
  if (flags.has("token2022_pausable")) extFlags.push("Pausable");
  if (flags.has("token2022_high_transfer_fee")) extFlags.push("High transfer fee");

  const extCheck: SafetyGateCheckItem =
    extFlags.length > 0
      ? {
          id: "ext",
          label: "Token-2022 extensions",
          status: "reject",
          detail: extFlags.join(", "),
        }
      : flags.has("token2022_extensions_unknown")
        ? {
            id: "ext",
            label: "Token-2022 extensions",
            status: "reject",
            detail: "Unverified program or extensions",
          }
        : {
            id: "ext",
            label: "Token-2022 extensions",
            status: "pass",
            detail: token.program === "spl-token" ? "Classic SPL Token" : "No risky extensions",
          };

  const liqCheck: SafetyGateCheckItem = flags.has("low_liquidity")
    ? { id: "liquidity", label: "Liquidity threshold", status: "reject", detail: "Below $10K min" }
    : flags.has("liquidity_unknown")
      ? { id: "liquidity", label: "Liquidity threshold", status: "caution", detail: "Unknown" }
      : { id: "liquidity", label: "Liquidity threshold", status: "pass", detail: "Meets minimum" };

  const top10Check: SafetyGateCheckItem = flags.has("high_holder_concentration")
    ? {
        id: "top10",
        label: "Top-10 concentration",
        status: "reject",
        detail: `${formatTop10Pct(token.top10HoldersPct)} (above 50% cap)`,
      }
    : flags.has("holder_concentration_unknown")
      ? { id: "top10", label: "Top-10 concentration", status: "caution", detail: "Unknown" }
      : {
          id: "top10",
          label: "Top-10 concentration",
          status: "pass",
          detail: formatTop10Pct(token.top10HoldersPct),
        };

  return [mintCheck, freezeCheck, extCheck, liqCheck, top10Check];
}
