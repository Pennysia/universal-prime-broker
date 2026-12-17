"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useContext, useEffect, useRef } from "react";
import { cx } from "../../lib/ui/cx";
import { WalletContext } from "../../lib/wallet/WalletProvider";
import { resolveCategoryTabHref } from "./category-tabs";
import { MoreMenu } from "./MoreMenu";
import styles from "./PrimaryNav.module.css";
import { useHeaderScroll } from "./useHeaderScroll";

export interface PrimaryNavProps {
  readonly pathname?: string | null;
  /** Render inline in the desktop header, as the desktop left icon rail, or as the mobile bottom tab bar. */
  readonly variant?: "header" | "sidebar" | "bottom";
  /** Opens a dropdown immediately (used in unit tests). */
  readonly initialOpenMenu?: "more";
}

export const EXPLORE_RESET_EVENT = "upb:explore-reset";

const EXPLORE_ACTIVE_HREFS: ReadonlySet<string> = new Set(["/explore", "/new-tokens"]);

function resolveNavActive(pathname: string | null): string | null {
  if (pathname?.startsWith("/t/")) return null;
  return resolveCategoryTabHref(pathname);
}

function NavIcon({
  children,
  size,
  strokeWidth = 1.8,
}: {
  readonly children: ReactNode;
  readonly size: number;
  readonly strokeWidth?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/**
 * Primary navigation:
 * - Desktop sidebar (`variant="sidebar"`): YouTube-style borderless vertical icon rail (Home,
 *   Explore, Trade, More) pinned below the moving stats bar to the bottom of the viewport.
 * - Desktop header (`variant="header"`): compact horizontal links (Explore, Trade, More).
 * - Mobile/tablet footer (`variant="bottom"`): Home, Explore, Trade, More, and Profile.
 */
export function PrimaryNav({
  pathname: pathnameProp,
  variant = "header",
  initialOpenMenu,
}: PrimaryNavProps = {}) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;
  const active = resolveNavActive(pathname);
  const exploreActive =
    active !== null && (EXPLORE_ACTIVE_HREFS.has(active) || active.startsWith("/explore?"));
  const tradeActive = Boolean(pathname?.startsWith("/t/"));
  const profileActive = pathname === "/profile" || pathname === "/portfolio";
  const bottom = variant === "bottom";
  const sidebar = variant === "sidebar";
  const showIcons = bottom || sidebar;
  const walletCtx = useContext(WalletContext);
  const signedIn = walletCtx?.auth.signedIn ?? false;
  const openSignIn = walletCtx?.auth.openSignIn ?? null;
  const navRef = useRef<HTMLElement>(null);
  const scrollHidden = useHeaderScroll(navRef, { mobileOnly: true, respectSuppress: false });
  const bottomHidden = bottom && scrollHidden;
  const iconSize = sidebar ? 26 : bottom ? 22 : 15;
  const iconStroke = bottom ? 1.9 : 1.8;

  useEffect(() => {
    if (!bottom) return;
    const root = document.documentElement;
    if (bottomHidden) root.dataset["footerHidden"] = "true";
    else delete root.dataset["footerHidden"];
    return () => {
      delete root.dataset["footerHidden"];
    };
  }, [bottom, bottomHidden]);

  return (
    <nav
      ref={navRef}
      className={cx(
        styles["nav"],
        sidebar && styles["navSidebar"],
        bottom && styles["navBottom"],
        bottomHidden && styles["navBottomHidden"],
      )}
      data-hidden={bottomHidden ? "true" : undefined}
      aria-label={bottom ? "Mobile navigation" : "Primary"}
    >
      {showIcons ? (
        <Link
          href="/"
          prefetch={false}
          className={cx(
            styles["link"],
            bottom && styles["tabItem"],
            sidebar && styles["sideItem"],
            active === "/" && styles["linkOn"],
          )}
          aria-current={active === "/" ? "page" : undefined}
        >
          <span className={styles["navIcon"]} aria-hidden="true">
            <NavIcon size={iconSize} strokeWidth={iconStroke}>
              <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />
            </NavIcon>
          </span>
          <span className={styles["navLabel"]}>Home</span>
        </Link>
      ) : null}

      <Link
        href="/explore"
        prefetch={false}
        className={cx(
          styles["link"],
          bottom && styles["tabItem"],
          sidebar && styles["sideItem"],
          exploreActive && styles["linkOn"],
        )}
        aria-current={exploreActive ? "page" : undefined}
        onClick={() => {
          if (pathname === "/explore" && typeof window !== "undefined") {
            window.dispatchEvent(new Event(EXPLORE_RESET_EVENT));
          }
        }}
      >
        {showIcons ? (
          <span className={styles["navIcon"]} aria-hidden="true">
            <NavIcon size={iconSize} strokeWidth={iconStroke}>
              <circle cx="12" cy="12" r="9" />
              <polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8" />
            </NavIcon>
          </span>
        ) : null}
        <span className={styles["navLabel"]}>Explore</span>
      </Link>

      <Link
        href="/t/SOL"
        prefetch={false}
        className={cx(
          styles["link"],
          bottom && styles["tabItem"],
          sidebar && styles["sideItem"],
          tradeActive && styles["linkOn"],
        )}
        aria-current={tradeActive ? "page" : undefined}
      >
        {showIcons ? (
          <span className={styles["navIcon"]} aria-hidden="true">
            <NavIcon size={iconSize} strokeWidth={iconStroke}>
              <path d="M7 7h11l-3-3M17 17H6l3 3" />
            </NavIcon>
          </span>
        ) : null}
        <span className={styles["navLabel"]}>Trade</span>
      </Link>

      <MoreMenu
        pathname={pathname}
        bottom={bottom}
        sidebar={sidebar}
        initialOpen={initialOpenMenu === "more"}
      />

      {bottom ? (
        signedIn ? (
          <Link
            href="/profile"
            prefetch={false}
            className={cx(styles["link"], styles["tabItem"], profileActive && styles["linkOn"])}
            aria-current={profileActive ? "page" : undefined}
          >
            <span className={styles["navIcon"]} aria-hidden="true">
              <NavIcon size={iconSize} strokeWidth={iconStroke}>
                <circle cx="12" cy="8" r="4" />
                <path d="M5 20a7 7 0 0 1 14 0" />
              </NavIcon>
            </span>
            <span className={styles["navLabel"]}>Profile</span>
          </Link>
        ) : (
          <button
            type="button"
            className={cx(styles["link"], styles["tabItem"])}
            onClick={() => openSignIn?.()}
          >
            <span className={styles["navIcon"]} aria-hidden="true">
              <NavIcon size={iconSize} strokeWidth={iconStroke}>
                <circle cx="12" cy="8" r="4" />
                <path d="M5 20a7 7 0 0 1 14 0" />
              </NavIcon>
            </span>
            <span className={styles["navLabel"]}>Profile</span>
          </button>
        )
      ) : null}
    </nav>
  );
}
