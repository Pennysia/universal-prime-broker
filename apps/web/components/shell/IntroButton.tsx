"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "../../lib/trade/use-popover";
import { useSheetDrag } from "../wallet/use-sheet-drag";
import styles from "./IntroButton.module.css";

/** Opens Intro from elsewhere (such as the mobile brand menu). */
export const OPEN_INTRO_EVENT = "pennysia:open-intro";

export interface IntroButtonProps {
  /** Opens the modal immediately (used in unit tests). */
  readonly initialOpen?: boolean;
}

export function InfoIcon({
  className,
  size = 20,
}: {
  readonly className?: string | undefined;
  readonly size?: number | undefined;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

export function CompassIcon({ className }: { className?: string | undefined }) {
  return <InfoIcon className={className} size={16} />;
}

const STEPS = [
  {
    title: "Pick a pair",
    body: "Choose from reviewed Solana tokens and enter the amount you want to swap.",
  },
  {
    title: "Compare net offers",
    body: "Up to 11 providers quote at once, ranked by what reaches your wallet after fees and rent.",
  },
  {
    title: "Sign once, guarded on-chain",
    body: "Pennysia simulates the swap and appends an on-chain minimum check. Your wallet only signs.",
  },
] as const;

/**
 * Topbar Intro button and three-step welcome modal: centered dialog on desktop and draggable
 * bottom sheet on mobile matching Sign-in and More menu modals.
 */
export function IntroButton({ initialOpen = false }: IntroButtonProps = {}) {
  const [open, setOpen] = useState(initialOpen);
  const presence = usePresence(open, 240);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useCallback(() => setOpen(false), []);

  useSheetDrag(cardRef, presence.mounted && presence.state === "open", close);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_INTRO_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_INTRO_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!presence.mounted || presence.state !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presence.mounted, presence.state]);

  const modal = presence.mounted ? (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener and Close button handle keyboard dismissal.
    // biome-ignore lint/a11y/noStaticElementInteractions: Backdrop click dismisses modal when clicking outside the sheet.
    <div
      className={styles["backdrop"]}
      data-state={presence.state}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={cardRef}
        className={styles["card"]}
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <span className={styles["handle"]} aria-hidden="true" />
        <div className={styles["head"]}>
          <h2 className={styles["title"]} id={titleId}>
            Welcome to Pennysia
          </h2>
          <button type="button" className={styles["close"]} aria-label="Close" onClick={close}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <p className={styles["lead"]}>
          Universal Prime Broker for Solana spot swaps and honest execution receipts.
        </p>
        <ol className={styles["steps"]}>
          {STEPS.map((step, i) => (
            <li key={step.title} className={styles["step"]}>
              <span className={styles["num"]} aria-hidden="true">
                {i + 1}
              </span>
              <span className={styles["stepBody"]}>
                <strong>{step.title}</strong>
                <span className={styles["stepHint"]}>{step.body}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className={styles["actions"]}>
          <Link href="/faq" className={styles["ghost"]} onClick={close}>
            Read the full guide
          </Link>
          <button type="button" className={styles["primary"]} onClick={close}>
            Get started
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={styles["trigger"]}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Intro"
        title="Intro"
        onClick={() => setOpen(true)}
      >
        <InfoIcon size={22} />
      </button>
      {modal !== null
        ? typeof document !== "undefined"
          ? createPortal(modal, document.body)
          : modal
        : null}
    </>
  );
}
