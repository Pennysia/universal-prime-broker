"use client";

import Link from "next/link";
import styles from "./Menu.module.css";

const PENNYSIA_MARK_PATH =
  "M276.1 351.3C276.1 391.2 243.8 423.5 203.9 423.5C164 423.5 131.7 391.2 131.7 351.3V282H160.6V351.3C160.6 375.2 180 394.6 203.9 394.6C227.8 394.6 247.2 375.2 247.2 351.3V166.5H276.1V351.3ZM102.8 279.1C94.9 279.1 88.4 272.6 88.4 264.7C88.4 256.7 94.9 250.2 102.8 250.2H244.3V279.1H102.8ZM160.6 105.8V247.3H131.7V105.8C131.7 97.9 138.2 91.4 146.1 91.4C154.1 91.4 160.6 97.9 160.6 105.8ZM99.9 163.6C92 163.6 85.5 157.1 85.5 149.1C85.5 141.2 92 134.7 99.9 134.7H348.3C388.2 134.7 420.5 167 420.5 206.9C420.5 246.8 388.2 279.1 348.3 279.1H279V250.2H348.3C372.2 250.2 391.6 230.8 391.6 206.9C391.6 183 372.2 163.6 348.3 163.6H99.9ZM247.2 102.9C247.2 95 253.7 88.5 261.7 88.5C269.6 88.5 276.1 95 276.1 102.9V131.8H247.2V102.9Z";

/** Plain Pennysia navbar logo linking directly to the homepage. */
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
      <svg
        className={styles["logoMarkMobile"]}
        width="28"
        height="28"
        viewBox="80 84 350 348"
        aria-hidden="true"
      >
        <path d={PENNYSIA_MARK_PATH} fill="currentColor" />
      </svg>
    </Link>
  );
}
