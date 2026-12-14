"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./AppHeader.module.css";
import { BrandMenu } from "./BrandMenu";
import { useAtPageTop, useHeaderScroll } from "./useHeaderScroll";

export interface AppHeaderProps {
  /** Very top single-row global stats ticker bar. */
  stats?: ReactNode;
  /** Primary navigation links rendered immediately to the right of the brand logo. */
  primaryNav?: ReactNode;
  /** Middle column (right-aligned GlobalSearch). */
  search?: ReactNode;
  /** Second header row (flush CategoryBar or NavLinks). */
  nav?: ReactNode;
  /** Right side of the topbar: Intro, Watchlist, wallet, and site menu. */
  actions?: ReactNode;
}

/**
 * Sticky Pennysia topbar: slides out smoothly on mobile downward scroll and reveals on upward
 * scroll, with global market stats at the very top, BrandMenu + primary links on the left,
 * search and actions on the right, and CategoryBar flush below.
 */
export function AppHeader({ stats, primaryNav, search, nav, actions }: AppHeaderProps) {
  const headerRef = useRef<HTMLElement>(null);
  const hidden = useHeaderScroll(headerRef);
  const atTop = useAtPageTop();

  useEffect(() => {
    const root = document.documentElement;
    if (hidden) root.dataset["headerHidden"] = "true";
    else delete root.dataset["headerHidden"];
    return () => {
      delete root.dataset["headerHidden"];
    };
  }, [hidden]);

  return (
    <>
      <header
        ref={headerRef}
        className={cx(
          styles["header"],
          !atTop && styles["headerScrolled"],
          hidden && styles["headerHidden"],
        )}
        data-hidden={hidden ? "true" : undefined}
        data-at-top={atTop ? "true" : undefined}
      >
        <div className={styles["topBar"]}>
          <div className={styles["wrap"]}>
            <div className={styles["card"]}>
              <div className={styles["main"]}>
                <div className={styles["left"]}>
                  <div className={styles["brand"]}>
                    <BrandMenu />
                    <span className={styles["srOnly"]}>Universal Prime Broker</span>
                  </div>
                  {primaryNav !== undefined ? (
                    <div className={styles["primary"]}>{primaryNav}</div>
                  ) : null}
                </div>
                <div className={styles["find"]}>{search}</div>
                <div className={styles["actions"]}>{actions}</div>
              </div>
              {nav !== undefined ? <div className={styles["subnav"]}>{nav}</div> : null}
            </div>
          </div>
        </div>
      </header>
      {stats !== undefined ? <div className={styles["statsBar"]}>{stats}</div> : null}
    </>
  );
}
