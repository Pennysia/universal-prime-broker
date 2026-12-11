"use client";

import { REVIEWED_TOKENS } from "@upb/core/tokens/reviewed";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { tokenPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { TokenLogo } from "../ui/TokenLogo";
import styles from "./CategoryBar.module.css";
import { isCurrent } from "./NavLinks";

const PRIMARY_TABS = [
  { href: "/", label: "Trade" },
  { href: "/report", label: "Fill Report" },
  { href: "/providers", label: "Providers" },
] as const;

const INFO_TABS = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/methodology", label: "Methodology" },
  { href: "/status", label: "Status" },
  { href: "/help", label: "Help" },
] as const;

/**
 * Second header row: primary sections, capsule shortcuts for all 10 reviewed tokens,
 * and reference pages — sitting flush on the header's bottom hairline.
 */
export function CategoryBar({ pathname: pathnameProp }: { pathname?: string | null }) {
  const hookPath = usePathname();
  const pathname = pathnameProp === undefined ? hookPath : pathnameProp;

  return (
    <nav className={styles["bar"]} aria-label="Sections and tokens">
      <div className={styles["scroll"]}>
        <div className={styles["group"]}>
          <div className={styles["row"]}>
            {PRIMARY_TABS.map((tab) => {
              const active = isCurrent(tab.href, pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], active && styles["tabOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>
        </div>

        <div className={styles["group"]}>
          <span className={styles["groupTag"]} aria-hidden="true">
            Tokens
          </span>
          <div className={styles["chips"]}>
            {REVIEWED_TOKENS.map((token) => {
              const href = tokenPath(token.symbol);
              const active = pathname === href;
              return (
                <Link
                  key={token.mint}
                  href={href}
                  className={cx(styles["chip"], active && styles["chipOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  <TokenLogo
                    url={token.logoUrl}
                    mint={token.mint}
                    symbol={token.symbol}
                    size={18}
                  />
                  <span>{token.symbol}</span>
                </Link>
              );
            })}
          </div>
        </div>

        <div className={styles["group"]}>
          <div className={styles["row"]}>
            {INFO_TABS.map((tab) => {
              const active = isCurrent(tab.href, pathname);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={cx(styles["tab"], active && styles["tabOn"])}
                  aria-current={active ? "page" : undefined}
                >
                  {tab.label}
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </nav>
  );
}
