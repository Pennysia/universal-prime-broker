"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useEffect, useId, useRef } from "react";
import styles from "./SignInModal.module.css";

export type SignInMethod = "google" | "apple" | "passkey" | "passkey-signup" | "wallet";
export type SignInBusy = "email" | "verify" | Exclude<SignInMethod, "wallet"> | null;

export interface SignInModalViewProps {
  readonly open: boolean;
  readonly step: "choose" | "code";
  readonly email: string;
  readonly code: string;
  readonly busy: SignInBusy;
  readonly error: string | null;
  readonly passkeyFallback?: boolean;
  readonly onEmailChange: (value: string) => void;
  readonly onCodeChange: (value: string) => void;
  readonly onSubmitEmail: () => void;
  readonly onSubmitCode: () => void;
  readonly onResendCode: () => void;
  readonly onChangeEmail: () => void;
  readonly onMethod: (method: SignInMethod) => void;
  readonly onClose: () => void;
}

const PENNYSIA_PATH =
  "M276.1 351.3C276.1 391.2 243.8 423.5 203.9 423.5C164 423.5 131.7 391.2 131.7 351.3V282H160.6V351.3C160.6 375.2 180 394.6 203.9 394.6C227.8 394.6 247.2 375.2 247.2 351.3V166.5H276.1V351.3ZM102.8 279.1C94.9 279.1 88.4 272.6 88.4 264.7C88.4 256.7 94.9 250.2 102.8 250.2H244.3V279.1H102.8ZM160.6 105.8V247.3H131.7V105.8C131.7 97.9 138.2 91.4 146.1 91.4C154.1 91.4 160.6 97.9 160.6 105.8ZM99.9 163.6C92 163.6 85.5 157.1 85.5 149.1C85.5 141.2 92 134.7 99.9 134.7H348.3C388.2 134.7 420.5 167 420.5 206.9C420.5 246.8 388.2 279.1 348.3 279.1H279V250.2H348.3C372.2 250.2 391.6 230.8 391.6 206.9C391.6 183 372.2 163.6 348.3 163.6H99.9ZM247.2 102.9C247.2 95 253.7 88.5 261.7 88.5C269.6 88.5 276.1 95 276.1 102.9V131.8H247.2V102.9Z";

const APPLE_PATH =
  "M16.5 12.6c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.2.8-.7 0-1.7-.7-2.8-.7-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4-.1 0-2.5-1-2.5-3.5zM14.4 6.1c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.6.6-1 1.7-.9 2.6 1 .1 2-.5 2.5-1.2z";

function StrokeIcon({ size, children }: { size: number; children: ReactNode }) {
  return (
    <svg
      className={styles["icon"]}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const METHOD_ROWS: readonly {
  readonly id: "google" | "apple" | "passkey" | "wallet";
  readonly idle: string;
  readonly active?: string;
  readonly icon: ReactNode;
}[] = [
  {
    id: "google",
    idle: "Continue with Google",
    active: "Opening Google…",
    icon: (
      <svg className={styles["icon"]} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5c-.2 1.2-1 2.3-2 3v2.5h3.3c1.9-1.8 3-4.4 3-7.4z"
          fill="#4285F4"
        />
        <path
          d="M12 22c2.8 0 5.1-.9 6.8-2.5l-3.3-2.5c-.9.6-2.1 1-3.5 1-2.7 0-4.9-1.8-5.7-4.2H2.9v2.6C4.6 19.8 8 22 12 22z"
          fill="#34A853"
        />
        <path
          d="M6.3 13.8c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.6H2.9C2.3 8.9 2 10.4 2 12s.3 3.1.9 4.4l3.4-2.6z"
          fill="#FBBC05"
        />
        <path
          d="M12 6c1.5 0 2.9.5 3.9 1.5l2.9-2.9C17.1 3 14.8 2 12 2 8 2 4.6 4.2 2.9 7.6l3.4 2.6C7.1 7.8 9.3 6 12 6z"
          fill="#EA4335"
        />
      </svg>
    ),
  },
  {
    id: "apple",
    idle: "Continue with Apple",
    active: "Opening Apple…",
    icon: (
      <svg className={styles["icon"]} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d={APPLE_PATH} fill="currentColor" />
      </svg>
    ),
  },
  {
    id: "passkey",
    idle: "Continue with passkey",
    active: "Checking passkey…",
    icon: (
      <StrokeIcon size={18}>
        <path d="M12 10a2 2 0 0 0-2 2c0 1.6-.2 3.3-.8 4.8M14 13.1c0 2.4-.2 4.6-1 6.7M17.3 21c.4-1.3.7-2.8.7-4.5V12a6 6 0 0 0-10-4.5M6.2 10.8A6 6 0 0 0 6 12v1c0 1.5-.3 3-.8 4.4M2.6 14.6A10 10 0 0 1 2 12a10 10 0 0 1 18-6M21.8 10a10 10 0 0 1-.8 7.5" />
      </StrokeIcon>
    ),
  },
  {
    id: "wallet",
    idle: "Continue with a wallet",
    icon: (
      <StrokeIcon size={18}>
        <rect x="3" y="6" width="18" height="13" rx="2.5" />
        <path d="M16 12.5h5M7 6V5a2 2 0 0 1 2-2h7" />
      </StrokeIcon>
    ),
  },
];

/** Custom Pennysia Sign-in modal in Pennysia's light/dark theme. */
export function SignInModalView(p: SignInModalViewProps) {
  const titleId = `signin-title-${useId()}`;
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!p.open) return;
    if (p.step === "code") codeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        p.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.open, p.step, p.onClose]);

  if (!p.open) return null;

  const off = p.busy !== null;
  const submit = (fn: () => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    fn();
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener and Close button handle keyboard dismissal.
    // biome-ignore lint/a11y/noStaticElementInteractions: Backdrop click dismisses modal when clicking outside the card.
    <div
      className={styles["backdrop"]}
      onClick={(e) => e.target === e.currentTarget && p.onClose()}
    >
      <div className={styles["card"]} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button type="button" className={styles["close"]} aria-label="Close" onClick={p.onClose}>
          <StrokeIcon size={15}>
            <path d="M6 6l12 12M18 6L6 18" />
          </StrokeIcon>
        </button>

        <div className={styles["header"]}>
          <span className={styles["badge"]}>
            <svg
              className={styles["icon"]}
              width="28"
              height="28"
              viewBox="80 84 350 348"
              aria-hidden="true"
            >
              <path d={PENNYSIA_PATH} fill="currentColor" />
            </svg>
          </span>
          <h2 id={titleId} className={styles["title"]}>
            Sign in to start trading
          </h2>
        </div>

        {p.step === "code" ? (
          <form className={styles["emailBlock"]} onSubmit={submit(p.onSubmitCode)}>
            <p className={styles["codePrompt"]}>
              Enter the 6-digit code sent to <span className={styles["codeEmail"]}>{p.email}</span>
            </p>
            <div className={styles["inputGroup"]}>
              <input
                ref={codeRef}
                aria-label="6-digit verification code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                className={styles["codeInput"]}
                value={p.code}
                disabled={off}
                onChange={(e) => p.onCodeChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
              <button
                type="submit"
                className={styles["primaryBtn"]}
                disabled={off || p.code.trim().length < 6}
              >
                {p.busy === "verify" ? "Verifying…" : "Verify"}
              </button>
            </div>
            <div className={styles["codeActions"]}>
              <button
                type="button"
                className={styles["linkBtn"]}
                disabled={off}
                onClick={p.onResendCode}
              >
                {p.busy === "email" ? "Sending…" : "Resend code"}
              </button>
              <button
                type="button"
                className={styles["linkBtn"]}
                disabled={off}
                onClick={p.onChangeEmail}
              >
                Change email
              </button>
            </div>
          </form>
        ) : (
          <form className={styles["emailBlock"]} onSubmit={submit(p.onSubmitEmail)}>
            <div className={styles["inputGroup"]}>
              <input
                aria-label="Email address"
                type="email"
                autoComplete="email"
                placeholder="your@email.com"
                className={styles["emailInput"]}
                value={p.email}
                disabled={off}
                onChange={(e) => p.onEmailChange(e.target.value)}
              />
              <button
                type="submit"
                className={styles["primaryBtn"]}
                disabled={off || p.email.trim() === ""}
              >
                {p.busy === "email" ? "Sending…" : "Continue"}
              </button>
            </div>
          </form>
        )}

        {p.error !== null ? (
          <p className={styles["error"]} role="status">
            {p.error}
          </p>
        ) : null}

        <div className={styles["divider"]} aria-hidden="true">
          <span className={styles["dividerLine"]} />
          <span>or</span>
          <span className={styles["dividerLine"]} />
        </div>

        <div className={styles["methods"]}>
          {METHOD_ROWS.map((m) => (
            <button
              key={m.id}
              type="button"
              className={styles["methodBtn"]}
              disabled={off}
              onClick={() => p.onMethod(m.id)}
            >
              {m.icon}
              {p.busy === m.id && m.active ? m.active : m.idle}
            </button>
          ))}
          {p.passkeyFallback ? (
            <p className={styles["passkeyPrompt"]} role="status">
              No passkey found on this device —{" "}
              <button
                type="button"
                className={styles["passkeyCreateBtn"]}
                disabled={off}
                onClick={() => p.onMethod("passkey-signup")}
              >
                {p.busy === "passkey-signup" ? "Creating passkey…" : "Create a new passkey"}
              </button>
            </p>
          ) : null}
        </div>

        <div className={styles["footer"]}>
          <p className={styles["legal"]}>
            By continuing, you agree to Pennysia&apos;s{" "}
            <Link href="/terms" onClick={p.onClose}>
              Terms of Use
            </Link>{" "}
            and{" "}
            <Link href="/privacy" onClick={p.onClose}>
              Privacy Notice
            </Link>
            .
          </p>
          <p className={styles["privy"]}>Protected by Privy</p>
        </div>
      </div>
    </div>
  );
}
