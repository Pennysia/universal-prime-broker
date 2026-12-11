"use client";

import "../styles/tokens.css";
import "./globals.css";
import styles from "./error.module.css";

export interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** Root-level fallback error boundary styled with CSS Modules (zero inline styles). */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  return (
    <html lang="en">
      <body>
        <main className={styles["page"]}>
          <section className={styles["panel"]} role="alert" aria-labelledby="global-error-title">
            <p className={styles["code"]}>Error</p>
            <h1 id="global-error-title" className={styles["title"]}>
              Something went wrong
            </h1>
            <p className={styles["message"]}>
              The application ran into an unexpected error. Try reloading this view.
            </p>
            {error.digest !== undefined ? (
              <p className={styles["digest"]}>Reference: {error.digest}</p>
            ) : null}
            <div className={styles["actions"]}>
              <button type="button" className={styles["primary"]} onClick={reset}>
                Try again
              </button>
              <a href="/" className={styles["secondary"]}>
                Go to Trade
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
