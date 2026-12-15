"use client";

import Link from "next/link";
import type { EnrichedToken } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import { BundleBuyCard } from "./BundleBuyCard";
import styles from "./pages.module.css";
import { COMPARE_MAX } from "./query-params";

export interface CategoryBundleCardProps {
  readonly anchor: string;
  readonly title: string;
  readonly about: string;
  readonly tokens: readonly EnrichedToken[];
}

/** Anchorable equal-weight basket card on /category/[slug] with one-checkout BundleBuy. */
export function CategoryBundleCard({ anchor, title, about, tokens }: CategoryBundleCardProps) {
  if (tokens.length < 2) return null;

  const compareSymbols = tokens
    .slice(0, COMPARE_MAX)
    .map((t) => t.symbol)
    .join(",");
  const compareHref = `/compare?tokens=${encodeURIComponent(compareSymbols)}`;
  const tradeHref = tokenPath(tokens[0]?.symbol ?? "SOL");
  const headingId = `${anchor}-heading`;

  return (
    <section id={anchor} className={styles["bundleCard"]} aria-labelledby={headingId}>
      <div className={styles["bundleHead"]}>
        <div className={styles["bundleCopy"]}>
          <div className={styles["titleRow"]}>
            <h2 id={headingId} className={styles["bundleTitle"]}>
              {title}
            </h2>
            <span className={styles["countPill"]}>{tokens.length} tokens · equal weight</span>
          </div>
          <p className={styles["bundleAbout"]}>{about}</p>
        </div>
        <div className={styles["bundleActions"]}>
          <Link href={compareHref} className={styles["ghostLink"]}>
            Compare basket
          </Link>
          <Link href={tradeHref} className={styles["ghostLink"]}>
            Trade single →
          </Link>
        </div>
      </div>

      <ul className={styles["bundleTokens"]} aria-label={`${title} constituents`}>
        {tokens.map((token) => (
          <li key={token.mint}>
            <Link href={tokenPath(token.symbol)} className={styles["bundleToken"]}>
              <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={20} />
              <span className={styles["bundleTokenSym"]}>{token.symbol}</span>
              <ChangeBadge value={token.change24hPct} variant="arrow" />
            </Link>
          </li>
        ))}
      </ul>

      <BundleBuyCard title={title} tokens={tokens} />
    </section>
  );
}
