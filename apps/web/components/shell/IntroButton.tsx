"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import styles from "./IntroButton.module.css";

/** Opens Intro from elsewhere (such as the mobile brand menu). */
export const OPEN_INTRO_EVENT = "pennysia:open-intro";

export function CompassIcon({ className }: { className?: string | undefined }) {
  return (
    <svg
      className={className}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M16.2 7.8l-2.6 5.8-5.8 2.6 2.6-5.8z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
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

/** Topbar Intro button and three-step welcome dialog (native <dialog>, zero inline styles). */
export function IntroButton() {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  useEffect(() => {
    const open = () => dialog.current?.showModal();
    window.addEventListener(OPEN_INTRO_EVENT, open);
    return () => window.removeEventListener(OPEN_INTRO_EVENT, open);
  }, []);
  return (
    <>
      <button
        type="button"
        className={styles["trigger"]}
        aria-haspopup="dialog"
        aria-label="Intro"
        onClick={() => dialog.current?.showModal()}
      >
        <CompassIcon />
        <span className={styles["label"]}>Intro</span>
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: <dialog> handles Escape natively; click closes on backdrop. */}
      <dialog
        ref={dialog}
        className={styles["dialog"]}
        aria-labelledby="intro-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div className={styles["panel"]}>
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
          <h2 className={styles["title"]} id="intro-title">
            Welcome to Pennysia
          </h2>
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
            <Link href="/how-it-works" className={styles["ghost"]} onClick={close}>
              Read the full guide
            </Link>
            <button type="button" className={styles["primary"]} onClick={close}>
              Get started
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
