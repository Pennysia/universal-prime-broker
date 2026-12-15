"use client";

import { useContext, useEffect, useId, useRef, useState } from "react";
import { cx } from "../../lib/ui/cx";
import type { CashProvider, FundingOutcome, WalletFunding } from "../../lib/wallet/privy-funding";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import { DepositCryptoView } from "./DepositCryptoView";
import styles from "./DepositModal.module.css";
import { DepositCashView, DepositIcon, DepositMethodsView, TokenBadgeStack } from "./DepositViews";
import { useCashProviders } from "./use-cash-providers";

export type DepositView = "methods" | "cash" | "crypto";

/** Same-tab navigation fallback when a popup checkout window is blocked (object for test spying). */
export const checkoutNav = {
  sameTab(url: string): void {
    window.location.assign(url);
  },
};

export interface CashProvidersState {
  readonly providers: readonly CashProvider[];
  readonly refresh: () => Promise<readonly CashProvider[] | null>;
  readonly getFresh: () => Promise<readonly CashProvider[] | null>;
}

export interface DepositModalProps {
  readonly open: boolean;
  readonly address: string;
  readonly onClose: () => void;
  /** Called when a Privy funding flow fails after closing the sheet, reopening on methods. */
  readonly onReopen?: () => void;
  /** Optional funding override (defaults to active Privy `WalletContext.auth.funding`). */
  readonly funding?: WalletFunding | null;
  /** Optional shared provider state from `DepositProvider` (avoids redundant quote fetches). */
  readonly providersState?: CashProvidersState;
  readonly walletName?: string | null;
  readonly initialView?: DepositView;
}

/**
 * Multi-rail Deposit sheet matching the original Pennysia design: Crypto (dotted Level-H Solana QR
 * + copy + Solana-only warning), Cash (regional Meld/Stripe/MoonPay card grid opening direct
 * verified checkouts or Privy's embedded Stripe window), and Bank transfer (Bridge / Coming soon).
 */
export function DepositModal({
  open,
  address,
  onClose,
  onReopen,
  funding: fundingProp,
  providersState,
  walletName: walletNameProp,
  initialView,
}: DepositModalProps) {
  const walletCtx = useContext(WalletContext);
  const funding = fundingProp !== undefined ? fundingProp : (walletCtx?.auth.funding ?? null);
  const walletName = walletNameProp ?? walletCtx?.store.get().name ?? "Pennysia wallet";
  const hasCard = Boolean(funding?.buyWithCard);
  const hasBank = Boolean(funding?.depositByBank);
  const hasFiat = hasCard || hasBank;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const copyTimer = useRef<number | null>(null);
  const cashBusy = useRef(false);
  const titleId = useId();
  const aboutId = useId();

  const [view, setView] = useState<DepositView>(initialView ?? (hasFiat ? "methods" : "crypto"));
  const [motion, setMotion] = useState<"none" | "forward" | "back">("none");
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const localProviders = useCashProviders(
    providersState ? null : funding?.cashProviders,
    providersState ? false : open,
  );
  const { providers, refresh, getFresh } = providersState ?? localProviders;

  useEffect(() => {
    if (!open) {
      setCopied(false);
      setWorking(false);
      return;
    }
    setView(initialView ?? (hasFiat ? "methods" : "crypto"));
    setMotion("none");
  }, [open, hasFiat, initialView]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!open || el === null) return;
    if (typeof el.showModal === "function") {
      try {
        if (!el.matches(":modal")) {
          if (el.open) el.close();
          el.showModal();
        }
      } catch {
        if (!el.open) el.showModal();
      }
    }
    return () => {
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
        copyTimer.current = null;
      }
      if (el.open && typeof el.close === "function") el.close();
    };
  }, [open]);

  if (!open) return null;

  const go = (next: DepositView) => {
    setMotion(next === "methods" ? "back" : "forward");
    setView(next);
  };

  const runPrivyFlow = async (flow: (() => Promise<FundingOutcome>) | null | undefined) => {
    if (!flow || cashBusy.current) return;
    cashBusy.current = true;
    onClose();
    const outcome = await flow().catch(() => "failed" as const);
    cashBusy.current = false;
    if (outcome === "failed") onReopen?.();
  };

  const onPickProvider = async (provider: CashProvider) => {
    if (working) return;
    if (provider.inWindow || !funding?.cashCheckout) {
      const buyCard = funding?.buyWithCard;
      if (!buyCard) return;
      setWorking(true);
      const fresh = await getFresh();
      setWorking(false);
      // Never let Privy silently substitute another provider if this one isn't in a fresh list.
      if (!fresh?.some((item) => item.id === provider.id)) return;
      void runPrivyFlow(() => buyCard(provider.id));
      return;
    }
    const popup = window.open("", "_blank");
    if (popup) popup.opener = null;
    setWorking(true);
    const res = await funding
      .cashCheckout(provider.id)
      .catch(() => ({ ok: false as const, reason: "failed" as const }));
    setWorking(false);
    if (!res.ok) {
      popup?.close();
      if (res.reason === "unavailable") void refresh();
      return;
    }
    if (popup && !popup.closed) popup.location.href = res.url;
    else checkoutNav.sameTab(res.url);
  };

  const onCopy = () => {
    void navigator.clipboard?.writeText(address).then(
      () => {
        setCopied(true);
        if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => {
          setCopied(false);
          copyTimer.current = null;
        }, 1800);
      },
      () => undefined,
    );
  };

  const heading =
    view === "methods" ? "Deposit" : view === "cash" ? "Deposit cash" : "Deposit crypto";

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: native <dialog> handles Escape via onCancel; backdrop click closes.
    <dialog
      ref={dialogRef}
      open
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={aboutId}
      className={styles["dialog"]}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles["panel"]}>
        <div
          key={view}
          className={cx(
            styles["view"],
            motion === "forward" && styles["viewForward"],
            motion === "back" && styles["viewBack"],
          )}
        >
          <div className={styles["head"]}>
            <div className={styles["headStack"]}>
              {view !== "methods" && hasFiat ? (
                <button type="button" className={styles["backBtn"]} onClick={() => go("methods")}>
                  <DepositIcon size={14}>
                    <path d="M15 6l-6 6 6 6" />
                  </DepositIcon>
                  Back
                </button>
              ) : null}
              <h2 id={titleId} className={styles["title"]}>
                {heading}
              </h2>
              {view === "cash" ? (
                <p id={aboutId} className={styles["subtitle"]}>
                  Choose who processes your card. You&apos;ll set the amount on their page.
                </p>
              ) : view === "methods" ? (
                <p id={aboutId} className={styles["destRow"]}>
                  <span>To {walletName}</span>
                  <span className={styles["destAddr"]}>
                    {address.slice(0, 4)}…{address.slice(-4)}
                  </span>
                </p>
              ) : (
                <p id={aboutId} className={styles["cryptoAbout"]}>
                  <TokenBadgeStack />
                  <span className={styles["cryptoAboutText"]}>
                    <strong>SOL and every Solana token</strong>{" "}
                    <span className={styles["mutedText"]}>
                      arrive here, usually within seconds.
                    </span>
                  </span>
                </p>
              )}
            </div>
            <button
              type="button"
              className={styles["closeBtn"]}
              aria-label="Close"
              onClick={onClose}
            >
              <DepositIcon size={16}>
                <path d="M6 6l12 12M18 6L6 18" />
              </DepositIcon>
            </button>
          </div>

          {view === "methods" ? (
            <DepositMethodsView
              providers={providers}
              hasCard={hasCard}
              hasBank={hasBank}
              onOpenCrypto={() => go("crypto")}
              onOpenCash={() => go("cash")}
              onBankTransfer={() => void runPrivyFlow(funding?.depositByBank)}
            />
          ) : view === "cash" ? (
            <DepositCashView
              providers={providers}
              working={working}
              onPickProvider={(p) => void onPickProvider(p)}
              onSwitchCrypto={() => go("crypto")}
            />
          ) : (
            <DepositCryptoView address={address} copied={copied} onCopy={onCopy} />
          )}
        </div>
      </div>
    </dialog>
  );
}
