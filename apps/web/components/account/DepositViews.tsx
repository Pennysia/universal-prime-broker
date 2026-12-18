"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import {
  type CashMethod,
  type CashProvider,
  PROVIDER_LOGO_IDS,
} from "../../lib/wallet/privy-funding";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./DepositModal.module.css";

const EXAMPLE_SYMBOLS = ["SOL", "USDC", "USDT", "JUP", "BONK"] as const;
const EXAMPLE_TOKENS = EXAMPLE_SYMBOLS.flatMap((sym) => {
  const hit = REVIEWED_TOKENS.find((t) => t.symbol === sym);
  return hit ? [hit] : [];
});

const METHOD_LABELS: Readonly<Record<CashMethod, string>> = {
  card: "Card",
  "apple-pay": "Apple Pay",
  "google-pay": "Google Pay",
};

const STACK_MAX = 5;

export function DepositIcon({
  children,
  size = 16,
}: {
  readonly children: ReactNode;
  readonly size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function ProviderBadge({
  id,
  name,
  small = false,
}: {
  readonly id: string;
  readonly name: string;
  readonly small?: boolean;
}) {
  const px = small ? 18 : 36;
  if (PROVIDER_LOGO_IDS.has(id)) {
    return (
      // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
      <img
        src={`/brand/providers/${id}.png`}
        width={px}
        height={px}
        alt=""
        aria-hidden="true"
        className={cx(styles["providerLogo"], small && styles["providerLogoSm"])}
      />
    );
  }
  return (
    <span
      className={cx(styles["providerInitial"], small && styles["providerInitialSm"])}
      aria-hidden="true"
    >
      {name.charAt(0)}
    </span>
  );
}

export function TokenBadgeStack() {
  return (
    <span className={styles["badgeStack"]} aria-hidden="true">
      {EXAMPLE_TOKENS.map((t) => (
        <TokenLogo key={t.mint} url={t.logoUrl} mint={t.mint} symbol={t.symbol} size={18} />
      ))}
    </span>
  );
}

function TrustFooter({ text }: { readonly text: string }) {
  return (
    <p className={styles["trustFoot"]}>
      <span className={styles["trustIcon"]} aria-hidden="true">
        <DepositIcon size={14}>
          <rect x="5" y="11" width="14" height="10" rx="2.5" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </DepositIcon>
      </span>
      <span>{text}</span>
    </p>
  );
}

function MethodRow({
  icon,
  title,
  detail,
  badges,
  soon,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: string;
  readonly badges?: ReactNode;
  readonly soon?: boolean;
  readonly onClick?: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={styles["methodRow"]}
        disabled={soon === true || onClick === undefined}
        aria-label={soon ? `${title} (coming soon)` : title}
        onClick={onClick}
      >
        <span className={styles["methodIcon"]} aria-hidden="true">
          {icon}
        </span>
        <span className={styles["methodText"]}>
          {badges ? (
            <span className={styles["methodHead"]}>
              <span className={styles["methodTitle"]}>{title}</span>
              <span className={styles["methodDivider"]} aria-hidden="true" />
              {badges}
            </span>
          ) : (
            <span className={styles["methodTitle"]}>{title}</span>
          )}
          <span className={styles["methodDetail"]}>{detail}</span>
        </span>
        {soon ? (
          <span className={styles["methodSoon"]}>Coming soon</span>
        ) : (
          <span className={styles["methodGo"]} aria-hidden="true">
            <DepositIcon size={16}>
              <path d="M9 6l6 6-6 6" />
            </DepositIcon>
          </span>
        )}
      </button>
    </li>
  );
}

export function DepositMethodsView({
  providers,
  hasCard,
  hasBank,
  onOpenCrypto,
  onOpenBridge,
  onOpenCash,
  onBankTransfer,
}: {
  readonly providers: readonly CashProvider[];
  readonly hasCard: boolean;
  readonly hasBank: boolean;
  readonly onOpenCrypto: () => void;
  readonly onOpenBridge?: () => void;
  readonly onOpenCash: () => void;
  readonly onBankTransfer: () => void;
}) {
  return (
    <>
      <ul className={styles["methodList"]}>
        <MethodRow
          icon={
            <DepositIcon size={20}>
              <circle cx="12" cy="12" r="8.5" />
              <path d="M8.5 12h7M12 8.5l3.5 3.5-3.5 3.5" />
            </DepositIcon>
          }
          title="Crypto"
          detail="Send from a wallet or exchange"
          badges={<TokenBadgeStack />}
          onClick={onOpenCrypto}
        />
        {onOpenBridge !== undefined ? (
          <MethodRow
            icon={
              <DepositIcon size={20}>
                <path d="M4 17h16M7 17V9a5 5 0 0 1 10 0v8" />
              </DepositIcon>
            }
            title="Bridge from another chain"
            detail="Fund from Base, Arbitrum, or Ethereum"
            onClick={onOpenBridge}
          />
        ) : null}
        {hasCard ? (
          <MethodRow
            icon={
              <DepositIcon size={20}>
                <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
                <circle cx="12" cy="12" r="2.5" />
                <path d="M6 9.5v.01M18 14.5v.01" />
              </DepositIcon>
            }
            title="Cash"
            detail="Buy USDC with your card"
            {...(providers.length > 0
              ? {
                  badges: (
                    <span className={styles["badgeStack"]} aria-hidden="true">
                      {providers.slice(0, STACK_MAX).map((p) => (
                        <ProviderBadge key={p.id} id={p.id} name={p.name} small />
                      ))}
                    </span>
                  ),
                }
              : {})}
            onClick={onOpenCash}
          />
        ) : null}
        <MethodRow
          icon={
            <DepositIcon size={20}>
              <path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
            </DepositIcon>
          }
          title="Bank transfer"
          detail="Your own account details"
          soon={!hasBank}
          {...(hasBank ? { onClick: onBankTransfer } : {})}
        />
      </ul>
      <TrustFooter text="Cash and bank deposits are handled by third-party payment providers." />
    </>
  );
}

export function DepositCashView({
  providers,
  working,
  onPickProvider,
  onSwitchCrypto,
}: {
  readonly providers: readonly CashProvider[];
  readonly working: boolean;
  readonly onPickProvider: (provider: CashProvider) => void;
  readonly onSwitchCrypto: () => void;
}) {
  return (
    <>
      {providers.length === 0 ? (
        <div className={styles["emptyRegion"]}>
          <p className={styles["emptyRegionText"]} role="status">
            <strong>No card provider serves your region right now.</strong>{" "}
            <span className={styles["emptyRegionMuted"]}>You can deposit crypto instead.</span>
          </p>
          <button type="button" className={styles["lightBtn"]} onClick={onSwitchCrypto}>
            Deposit crypto
          </button>
        </div>
      ) : (
        <ul className={styles["providerGrid"]} aria-label="Card providers">
          {providers.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className={styles["providerCard"]}
                aria-label={p.name}
                disabled={working}
                onClick={() => onPickProvider(p)}
              >
                <span className={styles["providerTop"]}>
                  <ProviderBadge id={p.id} name={p.name} />
                  {p.inWindow ? <span className={styles["providerTag"]}>In app</span> : null}
                </span>
                <span className={styles["providerName"]}>{p.name}</span>
                <span className={styles["providerMethods"]}>
                  {p.methods.map((m) => METHOD_LABELS[m]).join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <TrustFooter text="Payments are processed by the provider you select, which may ask you to verify your identity." />
    </>
  );
}
