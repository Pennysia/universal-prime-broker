"use client";

import type { TokenInfo } from "@upb/core/model/amount";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { isSafeHref, poolUrl, tokenUrl } from "../../lib/ui/links";
import { solanafmUrl } from "./depth/types";
import styles from "./TokenHeader.module.css";

function solanaExplorerUrl(mint: string): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(mint)}`;
}

/** Outbound tracker links + Explorer dropdown for the right side of `TokenHeader`. */
export function TokenHeaderActions({ token }: { readonly token: TokenInfo }) {
  const {
    open: menuOpen,
    setOpen: setMenuOpen,
    toggle: toggleMenu,
    ref: menuRef,
    hoverProps,
  } = usePopover({ hover: true });
  const menuPresence = usePresence(menuOpen);

  const coingeckoHref =
    token.coingeckoId === null
      ? null
      : `https://www.coingecko.com/en/coins/${encodeURIComponent(token.coingeckoId)}`;
  const geckoPoolHref = token.referencePool === null ? null : poolUrl(token.referencePool);
  const explorers = [
    { id: "solscan", label: "Solscan", href: tokenUrl(token.mint) },
    { id: "solanafm", label: "SolanaFM", href: solanafmUrl(token.mint) },
    { id: "solana", label: "Solana Explorer", href: solanaExplorerUrl(token.mint) },
    ...(geckoPoolHref !== null
      ? [{ id: "gecko-pool", label: "GeckoTerminal Pool", href: geckoPoolHref }]
      : []),
  ].filter(
    (item): item is { id: string; label: string; href: string } =>
      item.href !== null && isSafeHref(item.href),
  );

  return (
    <div className={styles["actions"]}>
      {coingeckoHref !== null ? (
        <a
          href={coingeckoHref}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["linkIcon"]}
          aria-label="CoinGecko (opens in a new tab)"
          title="CoinGecko"
        >
          {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
          <img
            src="/brand/sites/coingecko.png"
            width={18}
            height={18}
            alt=""
            className={styles["siteIcon"]}
          />
        </a>
      ) : null}
      {geckoPoolHref !== null ? (
        <a
          href={geckoPoolHref}
          target="_blank"
          rel="noopener noreferrer"
          className={styles["linkIcon"]}
          aria-label="GeckoTerminal Pool (opens in a new tab)"
          title="GeckoTerminal Pool"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 3v18h18" />
            <path d="m7 14 4-4 3 3 5-6" />
          </svg>
          <span className={styles["srOnly"]}>GeckoTerminal Pool</span>
        </a>
      ) : null}

      {explorers.length > 0 ? (
        <div ref={menuRef} className={styles["explorerWrap"]} {...hoverProps}>
          <button
            type="button"
            className={styles["explorerBtn"]}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={toggleMenu}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
            </svg>
            <span>Explorer</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={cx(styles["caret"], menuOpen && styles["caretOpen"])}
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {menuPresence.mounted ? (
            <div
              className={styles["explorerMenu"]}
              role="menu"
              aria-label={`${token.symbol} explorers`}
              data-dropdown="down"
              data-state={menuPresence.state}
            >
              {explorers.map((item) => (
                <a
                  key={item.id}
                  role="menuitem"
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles["explorerItem"]}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>{item.label}</span>
                  <span className={styles["explorerExt"]} aria-hidden="true">
                    ↗
                  </span>
                </a>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
