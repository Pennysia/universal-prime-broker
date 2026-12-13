"use client";

import { type ReactNode, useRef } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AppHeader.module.css";
import { BrandMenu } from "./BrandMenu";
import { useHeaderScroll } from "./useHeaderScroll";

export interface AppHeaderProps {
  /** Compact global market ticker rendered immediately to the right of the brand logo. */
  stats?: ReactNode;
  /** Compact GlobalSearch positioned right next to the actions cluster. */
  search?: ReactNode;
  /** Second header row (flush CategoryBar or NavLinks). */
  nav?: ReactNode;
  /** Right side of the topbar: Intro, separator, wallet, and site menu. */
  actions?: ReactNode;
}

/**
 * Sticky Pennysia topbar: slides out smoothly on mobile downward scroll and reveals on upward
 * scroll, with BrandMenu + market stats on the left, compact search next to actions on the right,
 * and CategoryBar flush below.
 */
export function AppHeader({ stats, search, nav, actions }: AppHeaderProps) {
  const headerRef = useRef<HTMLElement>(null);
  const hidden = useHeaderScroll(headerRef);

  return (
    <header
      ref={headerRef}
      className={cx(styles["header"], hidden && styles["headerHidden"])}
      data-hidden={hidden ? "true" : undefined}
    >
      <div className={styles["wrap"]}>
        <div className={styles["card"]}>
          <div className={styles["main"]}>
            <div className={styles["brand"]}>
              <BrandMenu />
              <span className={styles["srOnly"]}>Universal Prime Broker</span>
            </div>
            <div className={styles["stats"]}>{stats}</div>
            <div className={styles["find"]}>{search}</div>
            <div className={styles["actions"]}>{actions}</div>
          </div>
          {nav !== undefined ? <div className={styles["subnav"]}>{nav}</div> : null}
        </div>
      </div>
    </header>
  );
}
