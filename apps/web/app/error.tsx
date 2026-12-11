"use client";

import Link from "next/link";
import styles from "./error.module.css";

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** Route-level error boundary styled with CSS Modules (zero inline styles). */
export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main className={styles["page"]}>
      <section className={styles["panel"]} role="alert" aria-labelledby="error-title">
        <p className={styles["code"]}>Error</p>
        <h1 id="error-title" className={styles["title"]}>
          Something went wrong
        </h1>
        <p className={styles["message"]}>
          This view ran into an unexpected error. Try again, or return to the trade screen.
        </p>
        {error.digest !== undefined ? (
          <p className={styles["digest"]}>Reference: {error.digest}</p>
        ) : null}
        <div className={styles["actions"]}>
          <button type="button" className={styles["primary"]} onClick={reset}>
            Try again
          </button>
          <Link href="/" className={styles["secondary"]}>
            Go to Trade
          </Link>
        </div>
      </section>
    </main>
  );
}
