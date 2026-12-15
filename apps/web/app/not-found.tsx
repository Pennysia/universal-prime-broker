import Link from "next/link";
import { DotCode } from "../components/visuals/DotCode";
import styles from "./error.module.css";

/** Custom 404 page rendered directly on the canvas with Pennysia's dot-matrix display. */
export default function NotFound() {
  return (
    <main className={styles["page"]}>
      <section className={styles["status"]} aria-labelledby="not-found-title">
        <DotCode code="404" className={styles["mark"]} />
        <h1 id="not-found-title" className={styles["title"]}>
          Page not found
        </h1>
        <div className={styles["statusActions"]}>
          <Link href="/" className={styles["pillPrimary"]}>
            Back home
          </Link>
          <Link href="/explore" className={styles["pillSecondary"]}>
            Explore
          </Link>
        </div>
      </section>
    </main>
  );
}
