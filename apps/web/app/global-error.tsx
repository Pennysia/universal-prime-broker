"use client";

import "../styles/tokens.css";
import "./globals.css";
import { DotCode } from "../components/visuals/DotCode";
import styles from "./error.module.css";

export interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** Root-level fallback error boundary rendered directly on the canvas (zero inline styles). */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  return (
    <html lang="en">
      <body>
        <main className={styles["page"]}>
          <section className={styles["status"]} role="alert" aria-labelledby="global-error-title">
            <DotCode code="500" className={styles["mark"]} />
            <h1 id="global-error-title" className={styles["title"]}>
              Something went wrong
            </h1>
            {error.digest !== undefined ? <p className={styles["digest"]}>{error.digest}</p> : null}
            <div className={styles["statusActions"]}>
              <button type="button" className={styles["pillPrimary"]} onClick={reset}>
                Try again
              </button>
              <a href="/" className={styles["pillSecondary"]}>
                Back home
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
