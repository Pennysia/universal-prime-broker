import Link from "next/link";
import styles from "./NavLinks.module.css";

export const NAV_ITEMS = [
  { href: "/", label: "Trade" },
  { href: "/explore", label: "Explore" },
] as const;

/** True when `pathname` is the item's page or below it ("/" only matches itself). */
export function isCurrent(href: string, pathname: string | null): boolean {
  if (pathname === null) return false;
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function NavLinks({ pathname }: { pathname: string | null }) {
  return (
    <nav className={styles["nav"]} aria-label="Main">
      {NAV_ITEMS.map((item) => {
        const current = isCurrent(item.href, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={current ? styles["current"] : styles["link"]}
            aria-current={current ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
