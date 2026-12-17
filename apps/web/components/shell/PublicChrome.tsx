"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./PublicChrome.module.css";

export interface PublicChromeProps {
  readonly header: ReactNode;
  readonly stats?: ReactNode;
  readonly sidebar?: ReactNode;
  readonly footer: ReactNode;
  readonly children: ReactNode;
  /** Optional pathname override (used in unit tests). */
  readonly pathname?: string | null;
}

/**
 * Renders the public Pennysia navbar, desktop left sidebar rail, homepage-only moving stats
 * ticker, and footer on user-facing routes, while letting `/admin` render its own shell.
 */
export function PublicChrome({
  header,
  stats,
  sidebar,
  footer,
  children,
  pathname: pathnameProp,
}: PublicChromeProps) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  if (pathname !== null && (pathname === "/admin" || pathname.startsWith("/admin/"))) {
    return <>{children}</>;
  }
  const showStats = stats !== undefined && pathname === "/";
  return (
    <>
      {header}
      <div className={styles["shellBody"]}>
        {sidebar !== undefined ? <aside className={styles["sidebar"]}>{sidebar}</aside> : null}
        <div className={cx(styles["content"], !showStats && styles["contentCompact"])}>
          {showStats ? <div className={styles["statsBar"]}>{stats}</div> : null}
          <div className={styles["contentInner"]}>
            {children}
            {footer}
          </div>
        </div>
      </div>
    </>
  );
}
