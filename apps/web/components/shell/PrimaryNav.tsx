"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "../../lib/ui/cx";
import styles from "./AppHeader.module.css";
import { PRIMARY_TABS, resolveCategoryTabHref } from "./category-tabs";

/** Topbar primary links (Home, Market, News) rendered immediately to the right of the brand logo. */
export function PrimaryNav({ pathname: pathnameProp }: { pathname?: string | null }) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const active = resolveCategoryTabHref(pathname);

  return (
    <nav className={styles["primaryNav"]} aria-label="Primary">
      {PRIMARY_TABS.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={cx(styles["primaryLink"], tab.href === active && styles["primaryLinkOn"])}
          aria-current={tab.href === active ? "page" : undefined}
          prefetch={false}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
