/**
 * Pure formatting, SSE payload parsing, non-jarring graduation merge helpers, and
 * 5-pillar GT Score derivation for the `/new-tokens` sniper feed and research drawer.
 */
import type { GtScoreDetails } from "../../lib/market/token-intel";
import type {
  ApiErrorEnvelope,
  LaunchpadToken,
  NewTokensFilter,
  NewTokensResponse,
} from "../markets/types";
import type {
  ExecutableQuoteProbe,
  LaunchpadEventKind,
  LaunchpadStreamItem,
  LaunchpadStreamTransport,
  NewTokenProbeResponse,
} from "./launchpad-types";

export interface GtPillarRow {
  readonly key: keyof GtScoreDetails;
  readonly label: string;
  readonly score: number | null;
  readonly tone: "strong" | "moderate" | "weak" | "missing";
}

const VENUE_LABELS: Readonly<Record<string, string>> = {
  jupiter: "Jupiter",
  dflow: "DFlow",
  raydium: "Raydium",
  orca: "Orca",
  meteora: "Meteora",
  okx: "OKX DEX",
  titan: "Titan",
  zerox: "0x",
};

const EVENT_LABELS: Readonly<Record<LaunchpadEventKind, string>> = {
  launchpad_graduated: "Graduated",
  launchpad_new: "New launch",
  dex_new: "New DEX pool",
  pool_discovered: "New pool",
};

const PROBE_REASON_LABELS: Readonly<Record<string, string>> = {
  no_route: "No direct Solana venue returned a $100 USDC route",
  rate_limited: "Quote venues temporarily rate-limited",
  timeout: "Venue quote probe timed out",
  same_mint: "USDC cannot be probed against itself",
  no_wallet_free_providers: "No wallet-free quote venues enabled",
  quote_probe_unwired: "Live quote probe unavailable on this server",
  providers_disabled: "All quote venues are currently disabled",
  upstream_unavailable: "Quote venues temporarily unreachable",
  unquoted: "No executable $100 quote returned",
};

export function formatEventKindLabel(kind: LaunchpadEventKind): string {
  return EVENT_LABELS[kind];
}

export function formatVenueLabel(venue: string | null): string {
  if (venue === null || venue.trim() === "") return "—";
  const key = venue.trim().toLowerCase();
  return VENUE_LABELS[key] ?? venue.replace(/[-_]+/g, " ");
}

export function formatImpactBps(bps: number | null): string {
  if (bps === null || !Number.isFinite(bps)) return "—";
  const rounded = Math.round(bps);
  if (rounded === 0) return "< 1 bps";
  return `${rounded > 0 ? "+" : ""}${rounded} bps`;
}

export function formatProbeReason(reason: string | null): string {
  if (reason === null || reason.trim() === "") return "No executable $100 quote returned";
  return PROBE_REASON_LABELS[reason] ?? `Unquoted (${reason.replaceAll("_", " ")})`;
}

export function formatSignedUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function gtPillarTone(score: number | null): GtPillarRow["tone"] {
  if (score === null || !Number.isFinite(score)) return "missing";
  if (score >= 75) return "strong";
  if (score >= 50) return "moderate";
  return "weak";
}

export function buildGtScorePillars(
  details: GtScoreDetails | null | undefined,
): readonly GtPillarRow[] {
  const entries: readonly (readonly [keyof GtScoreDetails, string])[] = [
    ["pool", "Pool"],
    ["transaction", "Transactions"],
    ["creation", "Creation"],
    ["info", "Info"],
    ["holders", "Holders"],
  ];
  return entries.map(([key, label]) => {
    const raw = details?.[key] ?? null;
    const score = raw !== null && Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : null;
    return { key, label, score, tone: gtPillarTone(score) };
  });
}

/** Deduplicates incoming stream tokens against current feed without duplicating existing mints. */
export function mergeNewTokens(
  current: readonly LaunchpadToken[],
  incoming: readonly LaunchpadToken[],
  maxItems = 100,
): readonly LaunchpadToken[] {
  const seen = new Set<string>();
  const out: LaunchpadToken[] = [];
  for (const token of incoming) {
    if (seen.has(token.mint)) continue;
    seen.add(token.mint);
    out.push(token);
  }
  for (const token of current) {
    if (seen.has(token.mint)) continue;
    seen.add(token.mint);
    out.push(token);
  }
  return out.slice(0, maxItems);
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const parseTransport = (v: unknown): LaunchpadStreamTransport | null =>
  v === "ws" || v === "polling" ? v : null;

const VALID_KINDS = new Set<string>([
  "launchpad_new",
  "launchpad_graduated",
  "dex_new",
  "pool_discovered",
]);

export function parseStreamItem(raw: unknown): LaunchpadStreamItem | null {
  if (!isObj(raw)) return null;
  const id = raw["id"];
  const eventType = raw["eventType"];
  const ts = raw["ts"];
  const token = raw["token"];
  if (
    typeof id !== "string" ||
    typeof eventType !== "string" ||
    !VALID_KINDS.has(eventType) ||
    typeof ts !== "number" ||
    !Number.isFinite(ts) ||
    !isObj(token) ||
    typeof token["mint"] !== "string" ||
    !isObj(token["gates"])
  ) {
    return null;
  }
  return {
    id,
    eventType: eventType as LaunchpadEventKind,
    token: token as unknown as LaunchpadToken,
    launchpadPoolAddress:
      typeof raw["launchpadPoolAddress"] === "string" ? raw["launchpadPoolAddress"] : null,
    ts,
  };
}

export function parseSnapshotPayload(rawJson: string): {
  readonly transport: LaunchpadStreamTransport | null;
  readonly items: readonly LaunchpadStreamItem[];
  readonly observedAt: number | null;
} | null {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isObj(parsed)) return null;
    const rawItems = Array.isArray(parsed["items"]) ? parsed["items"] : [];
    const items = rawItems.map(parseStreamItem).filter((x): x is LaunchpadStreamItem => x !== null);
    const observedAt =
      typeof parsed["observedAt"] === "number" && Number.isFinite(parsed["observedAt"])
        ? parsed["observedAt"]
        : null;
    return { transport: parseTransport(parsed["transport"]), items, observedAt };
  } catch {
    return null;
  }
}

export function parseGraduationPayload(rawJson: string): {
  readonly transport: LaunchpadStreamTransport | null;
  readonly item: LaunchpadStreamItem;
  readonly observedAt: number | null;
} | null {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isObj(parsed)) return null;
    const item = parseStreamItem(parsed["item"]);
    if (item === null) return null;
    const observedAt =
      typeof parsed["observedAt"] === "number" && Number.isFinite(parsed["observedAt"])
        ? parsed["observedAt"]
        : null;
    return { transport: parseTransport(parsed["transport"]), item, observedAt };
  } catch {
    return null;
  }
}

/** Loads `/api/v1/new-tokens` without throwing on HTTP/network error envelopes. */
export async function fetchNewTokensList(
  filter: NewTokensFilter,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<
  | { readonly ok: true; readonly data: NewTokensResponse }
  | { readonly ok: false; readonly aborted: boolean; readonly message: string }
> {
  try {
    const res = await fetchFn(`/api/v1/new-tokens?filter=${filter}`, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    const body = (await res.json().catch(() => null)) as
      | NewTokensResponse
      | ApiErrorEnvelope
      | null;
    if (!res.ok || body === null || !("tokens" in body)) {
      return {
        ok: false,
        aborted: false,
        message:
          (body as ApiErrorEnvelope | null)?.error?.message ??
          "Unable to load newly discovered Solana pools right now.",
      };
    }
    return { ok: true, data: body };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { ok: false, aborted: true, message: "" };
    }
    return { ok: false, aborted: false, message: "Unable to reach the launchpad new-token feed." };
  }
}

/** Lazy client fetch for `/api/v1/new-tokens/:mint?probe=1` executable `$100` quote check. */
export async function fetchExecutableQuoteProbe(
  mint: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ExecutableQuoteProbe | null> {
  try {
    const res = await fetchFn(`/api/v1/new-tokens/${encodeURIComponent(mint)}?probe=1`, {
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as NewTokenProbeResponse | null;
    return body?.executableQuote ?? null;
  } catch {
    return null;
  }
}
