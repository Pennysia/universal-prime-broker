import type { ReactNode } from "react";
import styles from "./AppHeader.module.css";
import { BrandMenu } from "./BrandMenu";

export interface AppHeaderProps {
  /** Middle column (e.g. NavSearch). */
  search?: ReactNode;
  /** Second header row (e.g. CategoryBar or NavLinks). */
  nav?: ReactNode;
  /** Right side of the topbar: Intro, wallet, and site menu. */
  actions?: ReactNode;
}

/**
 * Sticky Pennysia topbar: BrandMenu on the left, search in the middle, actions on the right,
 * and the category/token bar directly beneath on the bottom hairline.
 */
export function AppHeader({ search, nav, actions }: AppHeaderProps) {
  return (
    <header className={styles["header"]}>
      <div className={styles["wrap"]}>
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
    </header>
  );
}
