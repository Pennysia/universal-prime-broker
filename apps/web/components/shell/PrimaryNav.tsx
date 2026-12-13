"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useRef } from "react";
import { usePopover } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { DISCOVER_TABS, resolveCategoryTabHref, TYPE_TABS } from "./category-tabs";
import { MoreMenu } from "./MoreMenu";
import styles from "./PrimaryNav.module.css";
import { useHeaderScroll } from "./useHeaderScroll";

interface NavDropdownItem {
  readonly href: string;
  readonly label: string;
}

export interface PrimaryNavProps {
  readonly pathname?: string | null;
  /** Render inline in the desktop header or as the fixed mobile/tablet bottom tab bar. */
  readonly variant?: "header" | "bottom";
  /** Opens a dropdown immediately (used in unit tests). */
  readonly initialOpenMenu?: "category" | "discover" | "more";
}

function resolveNavActive(pathname: string | null): string | null {
  if (pathname?.startsWith("/t/")) return null;
  return resolveCategoryTabHref(pathname);
}

function NavIcon({ children, size }: { readonly children: ReactNode; readonly size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

function NavDropdown({
  defaultLabel,
  ariaLabel,
  icon,
  items,
  activeHref,
  bottom,
  initialOpen = false,
}: {
  readonly defaultLabel: string;
  readonly ariaLabel: string;
  readonly icon: ReactNode;
  readonly items: readonly NavDropdownItem[];
  readonly activeHref: string | null;
  readonly bottom: boolean;
  readonly initialOpen?: boolean;
}) {
  const { open, setOpen, toggle, ref } = usePopover();
  const shown = open || initialOpen;
  const activeItem = items.find((item) => item.href === activeHref);
  const label = activeItem?.label ?? defaultLabel;
  const isActive = activeItem !== undefined;

  return (
    <div className={cx(styles["anchor"], bottom && styles["anchorBottom"])} ref={ref}>
      <button
        type="button"
        className={cx(
          styles["dropBtn"],
          bottom && styles["tabItem"],
          isActive && styles["linkOn"],
          shown && styles["dropBtnOpen"],
        )}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-label={ariaLabel}
        onClick={toggle}
      >
        <span className={styles["navIcon"]} aria-hidden="true">
          {icon}
        </span>
        <span className={styles["labelRow"]}>
          <span className={styles["navLabel"]}>{label}</span>
          <svg
            className={cx(styles["chev"], bottom && styles["chevSm"], shown && styles["chevOpen"])}
            width={bottom ? 10 : 12}
            height={bottom ? 10 : 12}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {shown ? (
        <div
          className={cx(styles["menu"], bottom && styles["menuBottom"])}
          role="menu"
          aria-label={ariaLabel}
        >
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
 * Primary navigation with icons on every item:
 * - Desktop header (`variant="header"`): Discover, Category, Market, and More (4-column menu
 *   including News; clicking the plain logo returns Home).
 * - Mobile/tablet footer (`variant="bottom"`): Home, Discover, Category, Market, and News.
 */
export function PrimaryNav({
  pathname: pathnameProp,
  variant = "header",
  initialOpenMenu,
}: PrimaryNavProps = {}) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const active = resolveNavActive(pathname);
  const bottom = variant === "bottom";
  const navRef = useRef<HTMLElement>(null);
  const scrollHidden = useHeaderScroll(navRef);
  const bottomHidden = bottom && scrollHidden;
  const iconSize = bottom ? 19 : 15;

  return (
    <nav
      ref={navRef}
      className={cx(
        styles["nav"],
        bottom && styles["navBottom"],
        bottomHidden && styles["navBottomHidden"],
      )}
      data-hidden={bottomHidden ? "true" : undefined}
      aria-label={bottom ? "Mobile navigation" : "Primary"}
    >
      {bottom ? (
        <Link
          href="/"
          className={cx(styles["link"], styles["tabItem"], active === "/" && styles["linkOn"])}
          aria-current={active === "/" ? "page" : undefined}
          prefetch={false}
        >
          <span className={styles["navIcon"]} aria-hidden="true">
            <NavIcon size={iconSize}>
              <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />
            </NavIcon>
          </span>
          <span className={styles["navLabel"]}>Home</span>
        </Link>
      ) : null}

      <NavDropdown
        defaultLabel="Discover"
        ariaLabel="Discover"
        items={DISCOVER_TABS}
        activeHref={active}
        bottom={bottom}
        initialOpen={initialOpenMenu === "discover"}
        icon={
          <NavIcon size={iconSize}>
            <path d="M12 3c.8 3.1 4.2 4.6 5.2 8.2.8 2.8-.6 6-3.2 7.5a5.8 5.8 0 0 1-8.2-5.2c0-2.1 1-4.1 2.2-5.6.2 1.6 1 2.6 2 3.1-.5-2.6.2-5.6 2-8z" />
          </NavIcon>
        }
      />

      <NavDropdown
        defaultLabel="Category"
        ariaLabel="Category"
        items={TYPE_TABS}
        activeHref={active}
        bottom={bottom}
        initialOpen={initialOpenMenu === "category"}
        icon={
          <NavIcon size={iconSize}>
            <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
            <circle cx="16.8" cy="7.2" r="3.3" />
            <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
            <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="3.25" />
          </NavIcon>
        }
      />

      <Link
        href="/markets"
        className={cx(
          styles["link"],
          bottom && styles["tabItem"],
          active === "/markets" && styles["linkOn"],
        )}
        aria-current={active === "/markets" ? "page" : undefined}
        prefetch={false}
      >
        <span className={styles["navIcon"]} aria-hidden="true">
          <NavIcon size={iconSize}>
            <path d="M4 18V6M4 18h16M8 14l3-4 3 2.5 5-6" />
          </NavIcon>
        </span>
        <span className={styles["navLabel"]}>Market</span>
      </Link>

      {bottom ? (
        <Link
          href="/news"
          className={cx(styles["link"], styles["tabItem"], active === "/news" && styles["linkOn"])}
          aria-current={active === "/news" ? "page" : undefined}
          prefetch={false}
        >
          <span className={styles["navIcon"]} aria-hidden="true">
            <NavIcon size={iconSize}>
              <path d="M5 5h11a1 1 0 0 1 1 1v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1zm12 4h2a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3" />
            </NavIcon>
          </span>
          <span className={styles["navLabel"]}>News</span>
        </Link>
      ) : (
        <MoreMenu pathname={pathname} initialOpen={initialOpenMenu === "more"} />
      )}
    </nav>
  );
}
