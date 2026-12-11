import type { TokenInfo } from "@upb/core/model/amount";
import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TokenProduct } from "../../../components/token/TokenProduct";
import { WalletProvider } from "../../../lib/wallet/WalletProvider";
import styles from "./token.module.css";

type Props = { params: Promise<{ symbol: string }> };

function resolveToken(raw: string): TokenInfo | null {
  let key: string;
  try {
    key = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const lower = key.toLowerCase();
  return REVIEWED_TOKENS.find((t) => t.symbol.toLowerCase() === lower || t.mint === key) ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  const token = resolveToken(symbol);
  if (token === null) return { title: "Token not found · Pennysia" };
  return {
    title: `Trade ${token.symbol} (${token.name}) · Pennysia`,
    description: `Compare live Solana swap quotes for ${token.name} (${token.symbol}) across 11 liquidity providers with on-chain minimum output protection.`,
  };
}

/** Token product page: institutional two-column frame with live chart, BuyBox, offers, and rail. */
export default async function TokenPage({ params }: Props) {
  const { symbol } = await params;
  const token = resolveToken(symbol);
  if (token === null) notFound();

  return (
    <main id="main" tabIndex={-1} className={styles["page"]}>
      <WalletProvider>
        <TokenProduct token={token} />
      </WalletProvider>
    </main>
  );
}
