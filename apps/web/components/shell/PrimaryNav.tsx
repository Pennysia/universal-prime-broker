"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { usePopover } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { DISCOVER_TABS, PRIMARY_TABS, resolveCategoryTabHref, TYPE_TABS } from "./category-tabs";
import styles from "./PrimaryNav.module.css";

interface NavDropdownItem {
  readonly href: string;
  readonly label: string;
}

export interface PrimaryNavProps {
  readonly pathname?: string | null;
  /** Opens a dropdown immediately (used in unit tests). */
  readonly initialOpenMenu?: "category" | "discover";
}

function resolveNavActive(pathname: string | null): string | null {
  if (pathname?.startsWith("/t/")) return null;
  return resolveCategoryTabHref(pathname);
}

function NavDropdown({
  defaultLabel,
  ariaLabel,
  icon,
  items,
  activeHref,
  initialOpen = false,
}: {
  readonly defaultLabel: string;
  readonly ariaLabel: string;
  readonly icon: ReactNode;
  readonly items: readonly NavDropdownItem[];
  readonly activeHref: string | null;
  readonly initialOpen?: boolean;
}) {
  const { open, setOpen, toggle, ref } = usePopover();
  const shown = open || initialOpen;
  const activeItem = items.find((item) => item.href === activeHref);
  const label = activeItem?.label ?? defaultLabel;
  const isActive = activeItem !== undefined;

  return (
    <div className={styles["anchor"]} ref={ref}>
      <button
        type="button"
        className={cx(
          styles["dropBtn"],
          isActive && styles["linkOn"],
          shown && styles["dropBtnOpen"],
        )}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-label={ariaLabel}
        onClick={toggle}
      >
        <span className={styles["dropIcon"]} aria-hidden="true">
          {icon}
        </span>
        <span>{label}</span>
        <svg
          className={cx(styles["chev"], shown && styles["chevOpen"])}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {shown ? (
        <div className={styles["menu"]} role="menu" aria-label={ariaLabel}>
          {items.map((item) => {
            const current = item.href === activeHref;
            return (
              <Link
                key={item.href}
                href={item.href}
                role="menuitem"
                className={cx(styles["item"], current && styles["itemOn"])}
                aria-current={current ? "page" : undefined}
                prefetch={false}
                onClick={() => setOpen(false)}
              >
                <span>{item.label}</span>
                {current ? (
                  <svg
                    className={styles["check"]}
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                ) : null}
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Topbar primary navigation beside the logo: Home, Market, News, Category dropdown (8 token
 * categories), and Discover dropdown (Trending, Hot, Top Gainers, Newly Listed). Each dropdown
 * adopts the active item's label when on a route inside that menu and reverts otherwise.
 */
export function PrimaryNav({ pathname: pathnameProp, initialOpenMenu }: PrimaryNavProps = {}) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const active = resolveNavActive(pathname);

  const homeTab = PRIMARY_TABS[0];
  const trailingTabs = PRIMARY_TABS.slice(1);

  return (
    <nav className={styles["nav"]} aria-label="Primary">
      <Link
        href={homeTab.href}
        className={cx(styles["link"], homeTab.href === active && styles["linkOn"])}
        aria-current={homeTab.href === active ? "page" : undefined}
        prefetch={false}
      >
        {homeTab.label}
      </Link>

      <NavDropdown
        defaultLabel="Discover"
        ariaLabel="Discover"
        items={DISCOVER_TABS}
        activeHref={active}
        initialOpen={initialOpenMenu === "discover"}
        icon={
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3c.8 3.1 4.2 4.6 5.2 8.2.8 2.8-.6 6-3.2 7.5a5.8 5.8 0 0 1-8.2-5.2c0-2.1 1-4.1 2.2-5.6.2 1.6 1 2.6 2 3.1-.5-2.6.2-5.6 2-8z" />
          </svg>
        }
      />

      <NavDropdown
        defaultLabel="Category"
        ariaLabel="Category"
        items={TYPE_TABS}
        activeHref={active}
        initialOpen={initialOpenMenu === "category"}
        icon={
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
            <circle cx="16.8" cy="7.2" r="3.3" />
            <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
            <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="3.25" />
          </svg>
        }
      />

      {trailingTabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          className={cx(styles["link"], tab.href === active && styles["linkOn"])}
          aria-current={tab.href === active ? "page" : undefined}
          prefetch={false}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
