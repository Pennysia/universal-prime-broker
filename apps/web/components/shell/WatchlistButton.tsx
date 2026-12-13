"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { useMemo } from "react";
import { useResource } from "../../lib/api/useResource";
import { useBookmarks } from "../../lib/market/bookmarks";
import { type EnrichedToken, enrichTokens, formatUsd } from "../../lib/market/catalog";
import { tokenPath } from "../../lib/providers/catalog";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import { ChangeBadge } from "../visuals/Change";
import styles from "./WatchlistButton.module.css";

const QUICK_ADD_SYMBOLS = ["SOL", "USDT", "cbBTC", "JUP", "ETH"] as const;

export interface WatchlistButtonProps {
  /** Opens the dropdown immediately (used in unit tests). */
  readonly initialOpen?: boolean;
  /** Overrides live bookmarked mints (used in unit tests). */
  readonly initialIds?: readonly string[];
  /** Overrides enriched token list (used in unit tests). */
  readonly tokens?: readonly EnrichedToken[];
}

function BookmarkSvg({ filled, className }: { filled?: boolean; className?: string }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.2-6.5 4.2v-16a1 1 0 0 1 1-1z" />
    </svg>
  );
}

/**
 * Pure presentational Watchlist dropdown button & modal (used by WatchlistButton and tests).
 */
export function WatchlistButtonView({
  initialOpen = false,
  initialIds,
  tokens: tokensProp,
}: WatchlistButtonProps = {}) {
  const { open, setOpen, toggle: togglePopover, ref, hoverProps } = usePopover({ hover: true });
  const { ids: liveIds, toggle: toggleBookmark } = useBookmarks();

  const shown = open || initialOpen;
  const presence = usePresence(shown);
  const idSet = useMemo(
    () => (initialIds !== undefined ? new Set(initialIds) : liveIds),
    [initialIds, liveIds],
  );

  const enriched = useMemo(() => tokensProp ?? enrichTokens(REVIEWED_TOKENS), [tokensProp]);

  const saved = useMemo(() => {
    const byMint = new Map<string, EnrichedToken>(enriched.map((t) => [t.mint, t]));
    const list: EnrichedToken[] = [];
    for (const mint of idSet) {
      const token = byMint.get(mint);
      if (token !== undefined) list.push(token);
    }
    return list;
  }, [enriched, idSet]);

  const quickAdds = useMemo(() => {
    const bySym = new Map(enriched.map((t) => [t.symbol, t]));
    return QUICK_ADD_SYMBOLS.flatMap((sym) => {
      const tok = bySym.get(sym);
      return tok !== undefined && !idSet.has(tok.mint) ? [tok] : [];
    });
  }, [enriched, idSet]);

  const close = () => setOpen(false);

  return (
    <div className={styles["anchor"]} ref={ref} {...hoverProps}>
      <button
        type="button"
        className={cx(styles["trigger"], shown && styles["triggerOpen"])}
        aria-haspopup="dialog"
        aria-expanded={shown}
        aria-label="Watchlist"
        onClick={togglePopover}
      >
        <BookmarkSvg className={styles["icon"] ?? ""} />
        <span className={styles["label"]}>Watchlist</span>
        <svg
          className={cx(styles["chev"], shown && styles["chevOpen"])}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {presence.mounted ? (
        <div
          className={styles["panel"]}
          role="dialog"
          aria-label="Watchlist"
          data-dropdown="down"
          data-state={presence.state}
        >
          <div className={styles["head"]}>
            <span className={styles["titleGroup"]}>
              <span className={styles["title"]}>Watchlist</span>
              <span className={styles["count"]}>{saved.length}</span>
            </span>
            <Link href="/bookmarks" className={styles["manageLink"]} onClick={close}>
              View all →
            </Link>
          </div>

          {saved.length > 0 ? (
            <>
              <ul className={styles["list"]} aria-label="Watchlist tokens">
                {saved.map((token) => (
                  <li key={token.mint} className={styles["row"]}>
                    <Link
                      href={tokenPath(token.symbol)}
                      className={styles["rowLink"]}
                      onClick={close}
                      prefetch={false}
                    >
                      <TokenLogo
                        url={token.logoUrl}
                        mint={token.mint}
                        symbol={token.symbol}
                        size={28}
                      />
                      <span className={styles["rowId"]}>
                        <span className={styles["rowSym"]}>{token.symbol}</span>
                        <span className={styles["rowName"]}>{token.name}</span>
                      </span>
                      <span className={styles["rowQuote"]}>
                        <span className={styles["rowPrice"]}>{formatUsd(token.priceUsd)}</span>
                        {token.change24hPct !== null ? (
                          <ChangeBadge
                            value={token.change24hPct}
                            variant="arrow"
                            className={styles["rowPct"] ?? ""}
                          />
                        ) : null}
                      </span>
                    </Link>
                    <button
                      type="button"
                      className={styles["removeBtn"]}
                      aria-label={`Remove ${token.symbol} from watchlist`}
                      title={`Remove ${token.symbol}`}
                      onClick={() => toggleBookmark(token.mint)}
                    >
                      <BookmarkSvg filled />
                    </button>
                  </li>
                ))}
              </ul>
              <div className={styles["foot"]}>
                <Link href="/markets" className={styles["addLink"]} onClick={close}>
                  + Add more tokens
                </Link>
              </div>
            </>
          ) : (
            <div className={styles["empty"]}>
              <span className={styles["emptyIcon"]} aria-hidden="true">
                <BookmarkSvg />
              </span>
              <p className={styles["emptyTitle"]}>Your watchlist is empty</p>
              <p className={styles["emptyBody"]}>
                Save tokens you want to track and jump straight into trading.
              </p>

              {quickAdds.length > 0 ? (
                <div className={styles["quickWrap"]}>
                  <span className={styles["quickLabel"]}>Quick add</span>
                  <div className={styles["quickRow"]}>
                    {quickAdds.map((token) => (
                      <button
                        key={token.mint}
                        type="button"
                        className={styles["quickBtn"]}
                        aria-label={`Add ${token.symbol} to watchlist`}
                        onClick={() => toggleBookmark(token.mint)}
                      >
                        <TokenLogo
                          url={token.logoUrl}
                          mint={token.mint}
                          symbol={token.symbol}
                          size={18}
                        />
                        <span>+ {token.symbol}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <Link href="/markets" className={styles["exploreBtn"]} onClick={close}>
                Explore markets →
              </Link>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Topbar Watchlist dropdown button connected to the live market resource, styled to match
 * IntroButton and opening a dropdown modal listing all bookmarked tokens with live prices.
 */
export function WatchlistButton(props: WatchlistButtonProps = {}) {
  const market = useResource("market", (api, signal) => api.market({ signal }));
  const tokens = useMemo(
    () => props.tokens ?? enrichTokens(REVIEWED_TOKENS, market.data?.tokens),
    [props.tokens, market.data],
  );
  return <WatchlistButtonView {...props} tokens={tokens} />;
}
