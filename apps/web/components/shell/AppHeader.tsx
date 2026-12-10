import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./AppHeader.module.css";

export interface AppHeaderProps {
  nav: ReactNode;
  /** Right side: the wallet button. */
  actions?: ReactNode;
}

/** Wordmark, navigation and the wallet slot. */
export function AppHeader({ nav, actions }: AppHeaderProps) {
  return (
    <header className={styles["header"]}>
      <div className={styles["inner"]}>
        <Link href="/" className={styles["wordmark"]}>
          Universal Prime Broker
        </Link>
        {nav}
        <div className={styles["actions"]}>{actions}</div>
      </div>
    </header>
  );
}
