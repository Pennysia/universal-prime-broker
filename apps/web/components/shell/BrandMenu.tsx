"use client";

import Link from "next/link";
import styles from "./Menu.module.css";

/** Full Pennysia navbar logo linking directly to the homepage across desktop, tablet, and mobile. */
export function BrandMenu() {
  return (
    <Link href="/" prefetch={false} className={styles["brandBtn"]} aria-label="Pennysia home">
      {/* Plain <img>: next/image emits inline styles blocked by our strict nonce CSP. */}
      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
      <img
        className={styles["logoLight"]}
        src="/brand/logo-on-light.svg"
        alt="Pennysia"
        width={117}
        height={28}
      />
      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
      <img
        className={styles["logoDark"]}
        src="/brand/logo-on-dark.svg"
        alt="Pennysia"
        width={117}
        height={28}
      />
    </Link>
  );
}
