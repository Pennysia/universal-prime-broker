import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./AppHeader.module.css";

export interface AppHeaderProps {
  nav: ReactNode;
  /** Right side: theme toggle and auxiliary actions. */
  actions?: ReactNode;
}

/** Framed sticky topbar: Pennysia mark, product label, pill navigation, and actions. */
export function AppHeader({ nav, actions }: AppHeaderProps) {
  return (
    <header className={styles["header"]}>
      <div className={styles["wrap"]}>
        <div className={styles["bar"]}>
          <Link href="/" className={styles["brand"]}>
            {/* Plain <img>: next/image emits inline styles blocked by our strict nonce CSP. */}
            {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
            <img
              className={styles["logoLight"]}
              src="/brand/logo-on-light.svg"
              alt=""
              width={108}
              height={26}
            />
            {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
            <img
              className={styles["logoDark"]}
              src="/brand/logo-on-dark.svg"
              alt=""
              width={108}
              height={26}
            />
            <span className={styles["divider"]} aria-hidden="true" />
            <span className={styles["wordmark"]}>Universal Prime Broker</span>
          </Link>
          <div className={styles["navSlot"]}>{nav}</div>
          <div className={styles["actions"]}>{actions}</div>
        </div>
      </div>
    </header>
  );
}
