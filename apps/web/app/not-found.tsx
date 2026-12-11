import Link from "next/link";
import styles from "./error.module.css";

/** Custom 404 page styled with CSS Modules (no Next.js default inline styles). */
export default function NotFound() {
  return (
    <main className={styles["page"]}>
      <section className={styles["panel"]} aria-labelledby="not-found-title">
        <p className={styles["code"]}>404</p>
        <h1 id="not-found-title" className={styles["title"]}>
          Page not found
        </h1>
        <p className={styles["message"]}>
          This page does not exist, or the order or report it pointed to has expired.
        </p>
        <div className={styles["actions"]}>
          <Link href="/" className={styles["primary"]}>
            Go to Trade
          </Link>
          <Link href="/report" className={styles["secondary"]}>
            Go to Report
          </Link>
        </div>
      </section>
    </main>
  );
}
