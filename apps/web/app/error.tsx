"use client";

import Link from "next/link";
import { DotCode } from "../components/visuals/DotCode";
import styles from "./error.module.css";

export interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/** Route-level error boundary rendered directly on the canvas (zero inline styles). */
export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main className={styles["page"]}>
      <section className={styles["status"]} role="alert" aria-labelledby="error-title">
        <DotCode code="500" className={styles["mark"]} />
        <h1 id="error-title" className={styles["title"]}>
          Something went wrong
        </h1>
        {error.digest !== undefined ? <p className={styles["digest"]}>{error.digest}</p> : null}
        <div className={styles["statusActions"]}>
          <button type="button" className={styles["pillPrimary"]} onClick={reset}>
            Try again
          </button>
          <Link href="/" className={styles["pillSecondary"]}>
            Back home
          </Link>
        </div>
      </section>
    </main>
  );
}
