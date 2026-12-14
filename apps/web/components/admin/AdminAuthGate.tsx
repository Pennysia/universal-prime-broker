"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AdminConsole.module.css";

export type AuthGateErrorKind = "invalid_token" | "not_configured" | "other";

export interface AdminAuthGateProps {
  readonly busy: boolean;
  readonly errorKind: AuthGateErrorKind | null;
  readonly errorMessage: string | null;
  readonly onUnlock: (token: string) => void;
}

/**
 * Clean operator unlock gate prompting for INTERNAL_TOKEN.
 * Token is kept in memory/sessionStorage only (never localStorage or env).
 */
export function AdminAuthGate({ busy, errorKind, errorMessage, onUnlock }: AdminAuthGateProps) {
  const [token, setToken] = useState("");
  const [revealed, setRevealed] = useState(false);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = token.trim();
    if (trimmed.length === 0 || busy) return;
    onUnlock(trimmed);
  };

  return (
    <section className={styles["gateWrap"]} aria-labelledby="admin-gate-heading">
      <div className={styles["gateCard"]}>
        <div className={styles["gateHeader"]}>
          <div className={styles["gateIcon"]} aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </div>
          <div className={styles["gateTitleBlock"]}>
            <h1 id="admin-gate-heading">Operator Admin Console</h1>
            <p className={styles["gateSubtitle"]}>
              Enter the server operator bearer token (<code>INTERNAL_TOKEN</code>) to view
              integration readiness, adjust runtime policy caps, and inspect the audit trail.
            </p>
          </div>
        </div>

        {errorKind === "not_configured" ? (
          <div className={cx(styles["alert"], styles["alertWarn"])} role="alert">
            <span className={styles["alertTitle"]}>Admin API not configured (503)</span>
            <p className={styles["alertBody"]}>
              The API server has no <code>INTERNAL_TOKEN</code> configured, so internal operator
              routes fail closed with 503. Set a strong token in your server <code>.env</code> and
              restart the API server:
            </p>
            <pre className={styles["codeBox"]}>
              INTERNAL_TOKEN=&lt;generate-a-32+-byte-random-secret&gt;
            </pre>
          </div>
        ) : null}

        {errorKind === "invalid_token" ? (
          <div className={cx(styles["alert"], styles["alertError"])} role="alert">
            <span className={styles["alertTitle"]}>Invalid operator token (401)</span>
            <p className={styles["alertBody"]}>
              {errorMessage ??
                "The token did not match the server's INTERNAL_TOKEN. Check for extra whitespace and try again."}
            </p>
          </div>
        ) : null}

        {errorKind === "other" && errorMessage !== null ? (
          <div className={cx(styles["alert"], styles["alertError"])} role="alert">
            <span className={styles["alertTitle"]}>Could not unlock console</span>
            <p className={styles["alertBody"]}>{errorMessage}</p>
          </div>
        ) : null}

        <form className={styles["gateForm"]} onSubmit={handleSubmit}>
          <div className={styles["fieldGroup"]}>
            <label htmlFor="admin-token-input" className={styles["fieldLabel"]}>
              Operator Bearer Token
            </label>
            <div className={styles["inputRow"]}>
              <input
                id="admin-token-input"
                name="internalToken"
                type={revealed ? "text" : "password"}
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Paste INTERNAL_TOKEN"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                className={cx(
                  styles["input"],
                  styles["inputWithBtn"],
                  styles["inputMono"],
                  errorKind === "invalid_token" && styles["inputError"],
                )}
              />
              <button
                type="button"
                className={styles["inputAction"]}
                onClick={() => setRevealed((prev) => !prev)}
                aria-pressed={revealed}
                aria-label={revealed ? "Hide token" : "Show token"}
              >
                {revealed ? "Hide" : "Show"}
              </button>
            </div>
            <p className={styles["fieldHint"]}>
              Held strictly in this browser tab&apos;s session memory; cleared immediately when you
              click Lock or on any 401 response.
            </p>
          </div>

          <button
            type="submit"
            disabled={busy || token.trim().length === 0}
            className={cx(styles["btn"], styles["btnPrimary"])}
          >
            {busy ? "Verifying token…" : "Unlock Admin Console"}
          </button>
        </form>

        <div className={styles["gateFoot"]}>
          <span>Fail-closed · SHA-256 timing-safe auth</span>
          <Link href="/status">Public Data Status</Link>
        </div>
      </div>
    </section>
  );
}
