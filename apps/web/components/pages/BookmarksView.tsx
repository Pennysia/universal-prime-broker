"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useMemo } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { enrichTokens, type TokenMarketData } from "../../lib/market/catalog";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./pages.module.css";
import { TokenCard } from "./TokenCard";

const POPULAR_SYMBOLS = ["SOL", "JUP", "BONK", "mSOL"] as const;

export interface BookmarksViewProps {
  readonly initialMarket?: readonly TokenMarketData[];
  readonly initialBookmarks?: ReadonlySet<string>;
}

export function BookmarksView({ initialMarket, initialBookmarks }: BookmarksViewProps) {
  const bookmarks = useBookmarks();
  const market = useResource("market", (api, signal) => api.market({ signal }));

  const marketRows = market.data?.tokens ?? initialMarket;
  const bookmarkIds = initialBookmarks ?? bookmarks.ids;

  const enriched = useMemo(() => enrichTokens(REVIEWED_TOKENS, marketRows), [marketRows]);

  const saved = useMemo(
    () => enriched.filter((token) => bookmarkIds.has(token.mint)),
    [enriched, bookmarkIds],
  );

  const popularTokens = useMemo(
    () =>
      POPULAR_SYMBOLS.map((sym) => enriched.find((t) => t.symbol === sym)).filter(
        (t): t is NonNullable<typeof t> => t !== undefined,
      ),
    [enriched],
  );

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <div className={styles["headerText"]}>
          <div className={styles["titleRow"]}>
            <h1>Watchlist</h1>
            <span className={styles["countPill"]}>
              {saved.length} {saved.length === 1 ? "token" : "tokens"}
            </span>
          </div>
          <p className={styles["lede"]}>
            Reviewed Solana tokens you&apos;ve starred. Kept locally in this browser — no account
            required.
          </p>
        </div>
        <div className={styles["headerActions"]}>
          <Link href="/" className={styles["ghostLink"]}>
            Explore all tokens
          </Link>
        </div>
      </header>

      {saved.length === 0 ? (
        <section className={styles["emptyPanel"]} aria-labelledby="watchlist-empty-title">
          <h2 id="watchlist-empty-title" className={styles["emptyTitle"]}>
            Your watchlist is empty
          </h2>
          <p className={styles["emptyBody"]}>
            Save reviewed Solana tokens here to follow live prices, 24-hour moves, and sparklines in
            one place. Add a few popular tokens below or explore the full catalog.
          </p>
          <div className={styles["quickRow"]}>
            {popularTokens.map((token) => (
              <button
                key={token.mint}
                type="button"
                className={styles["quickBtn"]}
                onClick={() => bookmarks.toggle(token.mint)}
              >
                <TokenLogo url={token.logoUrl} mint={token.mint} symbol={token.symbol} size={18} />
                <span>+ {token.symbol}</span>
              </button>
            ))}
            <Link href="/" className={styles["primaryLink"]}>
              Explore all tokens
            </Link>
          </div>
        </section>
      ) : (
        <ul className={styles["cardGrid"]}>
          {saved.map((token) => (
            <li key={token.mint}>
              <TokenCard token={token} saved onToggleBookmark={(mint) => bookmarks.toggle(mint)} />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
