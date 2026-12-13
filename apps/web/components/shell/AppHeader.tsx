"use client";

import { type ReactNode, useRef } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AppHeader.module.css";
import { BrandMenu } from "./BrandMenu";
import { useAtPageTop, useHeaderScroll } from "./useHeaderScroll";

export interface AppHeaderProps {
  /** Very top single-row global stats ticker bar. */
  stats?: ReactNode;
  /** Middle column (centered GlobalSearch). */
  search?: ReactNode;
  /** Second header row (flush CategoryBar or NavLinks). */
  nav?: ReactNode;
  /** Right side of the topbar: Intro, separator, wallet, and site menu. */
  actions?: ReactNode;
}

/**
 * Sticky Pennysia topbar: slides out smoothly on mobile downward scroll and reveals on upward
 * scroll, with global market stats at the very top, BrandMenu on the left, centered search in the
 * middle, actions on the right, and CategoryBar flush below.
 */
export function AppHeader({ stats, search, nav, actions }: AppHeaderProps) {
  const headerRef = useRef<HTMLElement>(null);
  const hidden = useHeaderScroll(headerRef);
  const atTop = useAtPageTop();

  return (
    <header
      ref={headerRef}
      className={cx(styles["header"], hidden && styles["headerHidden"])}
      data-hidden={hidden ? "true" : undefined}
    >
      {stats !== undefined ? (
        <div
          className={cx(styles["statsRow"], !atTop && styles["statsRowHidden"])}
          aria-hidden={!atTop || undefined}
          data-stats-hidden={!atTop ? "true" : undefined}
        >
          <div className={styles["statsInner"]}>{stats}</div>
        </div>
      ) : null}
      <div className={styles["wrap"]}>
        <div className={styles["card"]}>
          <div className={styles["main"]}>
            <div className={styles["brand"]}>
              <BrandMenu />
              <span className={styles["srOnly"]}>Universal Prime Broker</span>
            </div>
            <div className={styles["find"]}>{search}</div>
            <div className={styles["actions"]}>{actions}</div>
          </div>
          {nav !== undefined ? <div className={styles["subnav"]}>{nav}</div> : null}
        </div>
      </div>
    </header>
  );
}
