import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { profileToTokenInfo, type TokenProfileData } from "../../../components/token/profile-types";
import { TokenProduct } from "../../../components/token/TokenProduct";
import { WalletProvider } from "../../../lib/wallet/WalletProvider";
import styles from "./token.module.css";

type Props = { params: Promise<{ symbol: string }> };

interface ResolvedTokenEntry {
  readonly token: TokenInfo;
  readonly profile: TokenProfileData | null;
}

const DEFAULT_API_ORIGIN = "http://127.0.0.1:4020";
const HOST_RE = /^[a-z0-9.-]+(?::\d{1,5})?$/i;
const RESOLVE_TIMEOUT_MS = 3_000;

function resolveReviewed(key: string): TokenInfo | null {
  const lower = key.toLowerCase();
  return REVIEWED_TOKENS.find((t) => t.symbol.toLowerCase() === lower || t.mint === key) ?? null;
}

async function resolveServerOrigin(): Promise<string> {
  try {
    const h = await headers();
    const host = h.get("host")?.trim() ?? "";
    if (HOST_RE.test(host)) {
      const proto = h.get("x-forwarded-proto") === "https" ? "https" : "http";
      return `${proto}://${host}`;
    }
  } catch {
    // Non-request context (e.g. unit tests) falls back to the local API server.
  }
  return DEFAULT_API_ORIGIN;
}

async function fetchEcosystemEntry(key: string): Promise<ResolvedTokenEntry | null> {
  const origin = await resolveServerOrigin();
  const url = `${origin}/api/v1/tokens/${encodeURIComponent(key)}/profile`;
  try {
    const res = await fetch(url, {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const profile = (await res.json()) as TokenProfileData;
    const token = profileToTokenInfo(profile);
    if (token === null) return null;
    return { token, profile };
  } catch {
    return null;
  }
}

const resolveTokenEntry = cache(async (raw: string): Promise<ResolvedTokenEntry | null> => {
  let key: string;
  try {
    key = decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
  if (key.length === 0 || key.length > 128) return null;
  const reviewed = resolveReviewed(key);
  if (reviewed !== null) return { token: reviewed, profile: null };
  return fetchEcosystemEntry(key);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  const entry = await resolveTokenEntry(symbol);
  if (entry === null) return { title: "Token not found · Pennysia" };
  const { token } = entry;
  return {
    title: `Trade ${token.symbol} (${token.name}) · Pennysia`,
    description: `Compare live Solana swap quotes for ${token.name} (${token.symbol}) across 15 liquidity providers with on-chain minimum output protection.`,
  };
}

/** Token product page: institutional two-column frame for reviewed and Solana ecosystem tokens. */
export default async function TokenPage({ params }: Props) {
  const { symbol } = await params;
  const entry = await resolveTokenEntry(symbol);
  if (entry === null) notFound();

  return (
    <main id="main" tabIndex={-1} className={styles["page"]}>
      <WalletProvider>
        <TokenProduct token={entry.token} initialProfile={entry.profile} />
      </WalletProvider>
    </main>
  );
}
