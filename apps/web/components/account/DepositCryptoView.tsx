"use client";

import { type ReactNode, useId, useMemo } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./DepositModal.module.css";
import { DepositIcon } from "./DepositViews";
import { buildSolanaQrDots, type QrDotsLayout } from "./qr-dots";

/**
 * Solana's three-bar gradient mark drawn with pure SVG attributes (no inline styles).
 */
export function SolanaMark({ size = 28 }: { readonly size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 398 312" aria-hidden="true">
      <defs>
        <linearGradient
          id={`${id}-sol`}
          x1="360.9"
          y1="-37.5"
          x2="141.2"
          y2="383.3"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#00FFA3" />
          <stop offset="1" stopColor="#DC1FFF" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id}-sol)`}>
        <path d="M64.6 237.9c2.4-2.4 5.7-3.8 9.2-3.8h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1z" />
        <path d="M64.6 3.8C67.1 1.4 70.4 0 73.8 0h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7c-2.4 2.4-5.7 3.8-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1z" />
        <path d="M333.1 120.1c-2.4-2.4-5.7-3.8-9.2-3.8H6.5c-5.8 0-8.7 7-4.6 11.1l62.7 62.7c2.4 2.4 5.7 3.8 9.2 3.8h317.4c5.8 0 8.7-7 4.6-11.1z" />
      </g>
    </svg>
  );
}

/**
 * Dotted QR code in theme ink (white on dark, black on light — no tile) with rounded finder
 * squares and a cleared center patch for the Solana mark (Level H 30% ECC).
 */
function DotQr({ layout }: { readonly layout: QrDotsLayout }) {
  const { size, dots, finders } = layout;
  return (
    <svg
      className={styles["qrImg"]}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="QR code of your Solana wallet address"
    >
      <g fill="currentColor">
        {dots.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={0.42} />
        ))}
        {finders.map(([x, y]) => (
          <g key={`f${x}-${y}`}>
            <rect
              x={x + 0.5}
              y={y + 0.5}
              width={6}
              height={6}
              rx={1.9}
              fill="none"
              stroke="currentColor"
              strokeWidth={1}
            />
            <rect x={x + 2} y={y + 2} width={3} height={3} rx={1} />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Solana-only network warning matching the original Pennysia deposit sheet. */
export function SolanaOnlyWarning({ sending = false }: { readonly sending?: boolean }) {
  return (
    <ul className={styles["facts"]}>
      <li className={cx(styles["fact"], styles["warnFact"])}>
        <span className={cx(styles["factIcon"], styles["factGlyph"])} aria-hidden="true">
          <DepositIcon size={16}>
            <path d="M12 4l9 16H3z" />
            <path d="M12 10v4M12 17h.01" />
          </DepositIcon>
        </span>
        <span className={styles["factText"]}>
          {sending ? (
            <>
              <strong>Solana network only.</strong> Send only to a Solana address. If you send to an
              exchange, check that it accepts this token on Solana.
            </>
          ) : (
            <>
              <strong>Solana network only.</strong> Tokens sent on Ethereum, Base, Tron or any other
              network can&apos;t arrive here and may be lost.
            </>
          )}
        </span>
      </li>
    </ul>
  );
}

export function DepositCryptoView({
  address,
  copied,
  onCopy,
  onOpenBridge,
}: {
  readonly address: string;
  readonly copied: boolean;
  readonly onCopy: () => void;
  readonly onOpenBridge?: (() => void) | undefined;
}): ReactNode {
  const layout = useMemo(() => buildSolanaQrDots(address), [address]);

  return (
    <>
      <div className={styles["qrWrap"]}>
        {layout !== null ? (
          <>
            <DotQr layout={layout} />
            <span className={styles["qrMark"]} aria-hidden="true">
              <SolanaMark size={28} />
            </span>
          </>
        ) : (
          <span className={cx(styles["qrImg"], styles["qrLoading"])} aria-hidden="true" />
        )}
      </div>

      <div className={styles["addressWrap"]}>
        <div className={styles["addressHead"]}>
          <span className={styles["addressLabel"]}>Your address</span>
        </div>
        <button
          type="button"
          className={styles["addressBtn"]}
          onClick={onCopy}
          aria-label={copied ? "Address copied" : `Copy address ${address}`}
        >
          <code className={styles["monoAddress"]}>
            <span className={styles["addressEdge"]}>{address.slice(0, 4)}</span>
            {address.slice(4, -4)}
            <span className={styles["addressEdge"]}>{address.slice(-4)}</span>
          </code>
          <span
            className={cx(styles["copyIcon"], copied && styles["copyIconDone"])}
            aria-hidden="true"
          >
            <DepositIcon size={16}>
              {copied ? (
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              ) : (
                <>
                  <rect x="9" y="9" width="11" height="11" rx="2.5" />
                  <path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" />
                </>
              )}
            </DepositIcon>
          </span>
        </button>
      </div>

      <button type="button" className={styles["primaryBtn"]} onClick={onCopy}>
        {copied ? "Address copied" : "Copy address"}
      </button>

      {onOpenBridge !== undefined ? (
        <button type="button" className={styles["backBtn"]} onClick={onOpenBridge}>
          Bridge USDC from Ethereum, Base, Arbitrum →
        </button>
      ) : null}

      <SolanaOnlyWarning />
    </>
  );
}
