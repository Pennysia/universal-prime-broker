/**
 * Privy fiat on-ramp & bank-deposit helpers: feature flags, quote normalization,
 * checkout URL domain allowlisting, and destination wallet/asset/network verification.
 */
import type { PrivyFundingConfig, PrivyFundingEnv } from "./privy-config";

export type FundingEnvironment = PrivyFundingEnv;
export type { PrivyFundingConfig };
export type FundingOutcome = "done" | "closed" | "failed";
export type CashMethod = "card" | "apple-pay" | "google-pay";

export interface CashProvider {
  readonly id: string;
  readonly name: string;
  readonly methods: readonly CashMethod[];
  /** Pays inside Privy's modal (Stripe); external providers open their own checkout tab. */
  readonly inWindow: boolean;
}

export interface ProviderQuote {
  readonly provider: string;
  readonly sub_provider?: string | null;
  readonly payment_method: string;
  readonly payment_method_category?: string | null;
}

export type CashCheckout =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: "unavailable" | "failed" };

export interface WalletFunding {
  readonly environment: FundingEnvironment;
  readonly buyWithCard: ((provider?: string) => Promise<FundingOutcome>) | null;
  readonly cashProviders: (() => Promise<readonly CashProvider[]>) | null;
  readonly cashCheckout: ((provider: string) => Promise<CashCheckout>) | null;
  readonly depositByBank: (() => Promise<FundingOutcome>) | null;
}

/** Solana mainnet CAIP-2 id and canonical USDC mint used for all Privy fiat checkouts. */
export const CAIP2_SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" as const;
export const SOLANA_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as const;
export const DEFAULT_QUOTE_AMOUNT_USD = "50" as const;

export const DEFAULT_CASH_PROVIDERS: readonly CashProvider[] = [
  { id: "stripe", name: "Stripe", methods: ["card", "apple-pay", "google-pay"], inWindow: true },
  { id: "mercuryo", name: "Mercuryo", methods: ["card"], inWindow: false },
  { id: "alchemypay", name: "Alchemy Pay", methods: ["card"], inWindow: false },
  { id: "topper", name: "Topper", methods: ["card"], inWindow: false },
  { id: "banxa", name: "Banxa", methods: ["card"], inWindow: false },
  { id: "swapped", name: "Swapped", methods: ["card"], inWindow: false },
  { id: "moonpay", name: "MoonPay", methods: ["card"], inWindow: false },
];

export const PROVIDER_LOGO_IDS: ReadonlySet<string> = new Set([
  "stripe",
  "moonpay",
  "banxa",
  "mercuryo",
  "alchemypay",
  "swapped",
  "topper",
]);

export function bridgeProvider(env: FundingEnvironment): "bridge" | "bridge-sandbox" {
  return env === "production" ? "bridge" : "bridge-sandbox";
}

const USER_EXIT_MESSAGES: ReadonlySet<string> = new Set([
  "User exited flow",
  "User cancelled funding",
  "Payment method selection was cancelled",
  "USER_EXITED",
]);

export function classifyFundingError(err: unknown): "closed" | "failed" {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (USER_EXIT_MESSAGES.has(msg)) return "closed";
  // biome-ignore lint/suspicious/noConsole: only diagnostic trace when Privy's flow fails (no UI banner).
  console.warn("[deposit] Privy's funding flow failed:", msg || err);
  return "failed";
}

/** Only `"confirmed"` counts as done; `"submitted"` on popup close is treated as `"closed"`. */
export function classifyCardResult(result: unknown): "done" | "closed" {
  const status =
    typeof result === "object" && result !== null && "status" in result
      ? (result as { status: unknown }).status
      : undefined;
  return status === "confirmed" ? "done" : "closed";
}

const BRAND_LABELS: Readonly<Record<string, string>> = {
  STRIPE: "Stripe",
  MOONPAY: "MoonPay",
  BANXA: "Banxa",
  MERCURYO: "Mercuryo",
  ALCHEMYPAY: "Alchemy Pay",
  SWAPPED: "Swapped",
  TOPPER: "Topper",
  TRANSAK: "Transak",
  COINBASE: "Coinbase",
  COINBASEPAY: "Coinbase",
};

const METHOD_MAP: Readonly<Record<string, readonly CashMethod[]>> = {
  CREDIT_DEBIT_CARD: ["card"],
  APPLE_PAY: ["apple-pay"],
  GOOGLE_PAY: ["google-pay"],
  STRIPE_LINK: ["card", "apple-pay", "google-pay"],
};

function brandKeyOf(q: ProviderQuote): string {
  const base = q.provider.replace(/-sandbox$/, "");
  return (base === "meld" && q.sub_provider ? q.sub_provider : base).toUpperCase();
}

/** Normalizes Privy fiat quotes into unique provider cards (Stripe first, MoonPay last). */
export function cashProvidersFromQuotes(quotes: readonly ProviderQuote[]): CashProvider[] {
  const grouped = new Map<string, { name: string; methods: Set<CashMethod>; inWindow: boolean }>();
  for (const q of quotes) {
    const methods = METHOD_MAP[(q.payment_method_category ?? q.payment_method).toUpperCase()];
    if (!methods) continue;
    const base = q.provider.replace(/-sandbox$/, "");
    const brand = brandKeyOf(q);
    const cur = grouped.get(brand) ?? {
      name: BRAND_LABELS[brand] ?? `${brand.charAt(0)}${brand.slice(1).toLowerCase()}`,
      methods: new Set<CashMethod>(),
      inWindow: base === "stripe",
    };
    for (const m of methods) cur.methods.add(m);
    grouped.set(brand, cur);
  }
  const rank = (b: string) => (b === "STRIPE" ? 0 : b === "MOONPAY" ? 2 : 1);
  return [...grouped.entries()]
    .map(([brand, data], idx) => ({ brand, idx, data }))
    .sort((a, b) => rank(a.brand) - rank(b.brand) || a.idx - b.idx)
    .map(({ brand, data }) => ({
      id: brand.toLowerCase(),
      name: data.name,
      methods: (["card", "apple-pay", "google-pay"] as const).filter((m) => data.methods.has(m)),
      inWindow: data.inWindow,
    }));
}

export function pickQuoteForProvider(
  quotes: readonly ProviderQuote[],
  providerId: string,
): ProviderQuote | null {
  const target = providerId.toLowerCase();
  const matches = quotes.filter((q) => brandKeyOf(q).toLowerCase() === target);
  const card = matches.find(
    (q) => (q.payment_method_category ?? q.payment_method).toUpperCase() === "CREDIT_DEBIT_CARD",
  );
  return card ?? matches[0] ?? null;
}

const ALLOWED_CHECKOUT_HOSTS = [
  "moonpay.com",
  "mercuryo.io",
  "alchemypay.org",
  "banxa.com",
  "swapped.com",
  "topperpay.com",
  "transak.com",
  "meld.io",
  "meldcrypto.com",
] as const;

/** Admits only `https://` URLs with no embedded credentials on verified provider domains. */
export function verifyCheckoutUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_CHECKOUT_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
    ? parsed.toString()
    : null;
}

const DESTINATION_RULES: readonly {
  readonly host: string;
  readonly walletParam: string;
  readonly assetParams: Readonly<Record<string, readonly string[]>>;
}[] = [
  {
    host: "moonpay.com",
    walletParam: "walletAddress",
    assetParams: { currencyCode: ["usdc_sol"] },
  },
  {
    host: "mercuryo.io",
    walletParam: "address",
    assetParams: { currency: ["USDC"], network: ["SOLANA"] },
  },
  {
    host: "alchemypay.org",
    walletParam: "address",
    assetParams: { crypto: ["USDC"], network: ["SOL"] },
  },
  {
    host: "swapped.com",
    walletParam: "walletAddress",
    assetParams: { currencyCode: ["USDC_SOLANA"] },
  },
];

function decodeTopperTarget(
  jwt: string | null,
): { address?: unknown; asset?: unknown; network?: unknown } | null {
  const payload = jwt?.split(".")[1];
  if (!payload) return null;
  try {
    const raw = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const target = (JSON.parse(raw) as { target?: unknown }).target;
    return typeof target === "object" && target !== null
      ? (target as { address?: unknown; asset?: unknown; network?: unknown })
      : null;
  } catch {
    return null;
  }
}

/**
 * Verifies a provider checkout URL targets `wallet` as USDC on Solana mainnet.
 * Returns `"yes"` if verified, `"no"` if mismatched/malformed (refused), or `"sealed"` for opaque tokens.
 */
export function verifyCheckoutDestination(url: string, wallet: string): "yes" | "no" | "sealed" {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "no";
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "topperpay.com" || host.endsWith(".topperpay.com")) {
    const target = decodeTopperTarget(parsed.searchParams.get("bt"));
    return target?.address === wallet && target.asset === "USDC" && target.network === "solana"
      ? "yes"
      : "no";
  }
  const rule = DESTINATION_RULES.find((r) => host === r.host || host.endsWith(`.${r.host}`));
  if (!rule) return "sealed";
  if (parsed.searchParams.get(rule.walletParam) !== wallet) return "no";
  for (const [param, allowed] of Object.entries(rule.assetParams)) {
    const val = parsed.searchParams.get(param);
    if (val === null || !allowed.includes(val)) return "no";
  }
  return "yes";
}
