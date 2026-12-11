import type { ReactNode } from "react";
import styles from "./AppHeader.module.css";
import { BrandMenu } from "./BrandMenu";

export interface AppHeaderProps {
  /** Middle column (centered GlobalSearch). */
  search?: ReactNode;
  /** Second header row (flush CategoryBar or NavLinks). */
  nav?: ReactNode;
  /** Right side of the topbar: Intro, separator, wallet, and site menu. */
  actions?: ReactNode;
}

/**
 * Sticky Pennysia topbar: BrandMenu on the left, centered search in the middle,
 * actions on the right, and the category bar flush on the bottom hairline.
 */
export function AppHeader({ search, nav, actions }: AppHeaderProps) {
  return (
    <header className={styles["header"]}>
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
