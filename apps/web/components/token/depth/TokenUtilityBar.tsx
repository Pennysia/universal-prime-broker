"use client";

/**
 * Compact utility strip for `/t/[symbol]`:
 * - CopyAddress pill (copies mint with copied state)
 * - ExplorerMenu popover (Solscan, SolanaFM, GeckoTerminal links)
 * - PriceAlertButton + `<dialog>` PriceAlertModal
 * - MobileBuyBar sticky bottom bar for mobile viewports (`Buy {symbol}` / `Sell {symbol}`)
 */

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "../../../lib/market/catalog";
import { usePresence } from "../../../lib/trade/use-popover";
import { cx } from "../../../lib/ui/cx";
import { isSafeHref, poolUrl, tokenUrl } from "../../../lib/ui/links";
import { CopyAddress } from "../../ui/CopyAddress";
import styles from "./Depth.module.css";
import { PriceAlertModal } from "./PriceAlertModal";
import { type AlertView, geckoTokenUrl, solanafmUrl, type VapidStatusResponse } from "./types";

export interface ExplorerMenuProps {
  readonly mint: string;
  readonly symbol: string;
  readonly referencePool?: string | null;
  readonly defaultOpen?: boolean;
}

/** Popover menu linking to Solscan, SolanaFM, and GeckoTerminal for a validated mint. */
export function ExplorerMenu({
  mint,
  symbol,
  referencePool = null,
  defaultOpen = false,
}: ExplorerMenuProps) {
  const [open, setOpen] = useState(defaultOpen);
  const presence = usePresence(open);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const items = [
    { id: "solscan", label: "Solscan", hint: "Token", href: tokenUrl(mint) },
    { id: "solanafm", label: "SolanaFM", hint: "Explorer", href: solanafmUrl(mint) },
    { id: "geckoterminal", label: "GeckoTerminal", hint: "Markets", href: geckoTokenUrl(mint) },
    ...(referencePool
      ? [
          {
            id: "gecko-pool",
            label: "GeckoTerminal Pool",
            hint: "Pool",
            href: poolUrl(referencePool),
          },
        ]
      : []),
  ].filter(
    (item): item is { id: string; label: string; hint: string; href: string } =>
      item.href !== null && isSafeHref(item.href),
  );

  if (items.length === 0) return null;

  return (
    <div ref={wrapRef} className={styles["popoverWrap"]}>
      <button
        type="button"
        className={styles["utilBtn"]}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Open ${symbol} in block explorers`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span>Explorers</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {presence.mounted ? (
        <div
          className={styles["menu"]}
          role="menu"
          aria-label={`${symbol} explorers`}
          data-dropdown="down"
          data-state={presence.state}
        >
          {items.map((item) => (
            <a
              key={item.id}
              role="menuitem"
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className={styles["menuItem"]}
              onClick={() => setOpen(false)}
            >
              <span>{item.label}</span>
              <span className={styles["menuHint"]}>{item.hint} ↗</span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export interface PriceAlertButtonProps {
  readonly mint: string;
  readonly symbol: string;
  readonly currentPriceUsd?: number | null | undefined;
  readonly initialVapid?: VapidStatusResponse | null | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly variant?: "compact" | "block" | undefined;
  readonly onCreated?: ((alert: AlertView) => void) | undefined;
}

/** Button + modal dialog for configuring Web Push price alerts on the token. */
export function PriceAlertButton({
  mint,
  symbol,
  currentPriceUsd = null,
  initialVapid = null,
  defaultOpen = false,
  variant = "compact",
  onCreated,
}: PriceAlertButtonProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <button
        type="button"
        className={variant === "block" ? styles["alertBlockBtn"] : styles["utilBtn"]}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <span>Price alert</span>
      </button>

      <PriceAlertModal
        open={open}
        mint={mint}
        symbol={symbol}
        currentPriceUsd={currentPriceUsd}
        initialVapid={initialVapid}
        onClose={() => setOpen(false)}
        onCreated={onCreated}
      />
    </>
  );
}

export interface MobileBuyBarProps {
  readonly symbol: string;
  readonly priceUsd?: number | null | undefined;
  readonly onBuy?: (() => void) | undefined;
  readonly onSell?: (() => void) | undefined;
  readonly className?: string | undefined;
}

/** Sticky bottom trade trigger bar displayed on mobile viewports. */
export function MobileBuyBar({
  symbol,
  priceUsd = null,
  onBuy,
  onSell,
  className,
}: MobileBuyBarProps) {
  return (
    <section className={cx(styles["mobileBar"], className)} aria-label={`Quick trade ${symbol}`}>
      <div className={styles["mobileInfo"]}>
        <span className={styles["mobileSymbol"]}>{symbol}</span>
        <span className={styles["mobilePrice"]}>{formatUsd(priceUsd)}</span>
      </div>
      <div className={styles["mobileActions"]}>
        <button type="button" className={styles["mobileBuyBtn"]} onClick={onBuy}>
          Buy {symbol}
        </button>
        <button type="button" className={styles["mobileSellBtn"]} onClick={onSell}>
          Sell {symbol}
        </button>
      </div>
    </section>
  );
}

export interface TokenUtilityBarProps {
  readonly mint: string;
  readonly symbol: string;
  readonly referencePool?: string | null | undefined;
  readonly currentPriceUsd?: number | null | undefined;
  readonly initialVapid?: VapidStatusResponse | null | undefined;
  readonly onBuy?: (() => void) | undefined;
  readonly onSell?: (() => void) | undefined;
  readonly onAlertCreated?: ((alert: AlertView) => void) | undefined;
  readonly showMobileBar?: boolean | undefined;
  readonly className?: string | undefined;
}

/** Compact utility strip uniting CopyAddress, ExplorerMenu, PriceAlertButton, and MobileBuyBar. */
export function TokenUtilityBar({
  mint,
  symbol,
  referencePool = null,
  currentPriceUsd = null,
  initialVapid = null,
  onBuy,
  onSell,
  onAlertCreated,
  showMobileBar = true,
  className,
}: TokenUtilityBarProps) {
  return (
    <>
      <div
        className={cx(styles["utilityBar"], className)}
        role="toolbar"
        aria-label={`${symbol} tools`}
      >
        <div className={styles["utilityGroup"]}>
          <CopyAddress address={mint} />
          <ExplorerMenu mint={mint} symbol={symbol} referencePool={referencePool} />
        </div>
        <div className={styles["utilityGroup"]}>
          <PriceAlertButton
            mint={mint}
            symbol={symbol}
            currentPriceUsd={currentPriceUsd}
            initialVapid={initialVapid}
            onCreated={onAlertCreated}
          />
        </div>
      </div>
      {showMobileBar ? (
        <MobileBuyBar symbol={symbol} priceUsd={currentPriceUsd} onBuy={onBuy} onSell={onSell} />
      ) : null}
    </>
  );
}

export { PriceAlertModal };
