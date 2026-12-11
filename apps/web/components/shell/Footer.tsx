import type { AttributionLine } from "@upb/core/contract/meta";
import Link from "next/link";
import { AttributionMark } from "../ui/AttributionMark";
import styles from "./Footer.module.css";

export interface FooterLink {
  readonly href: string;
  readonly label: string;
}

/** Site-wide legal disclosure routes linked from the footer. */
export const LEGAL_LINKS: readonly FooterLink[] = [
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
];

/** Informational routes linked from the site footer. */
export const SITE_LINKS: readonly FooterLink[] = [
  { href: "/compare", label: "Compare" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/providers", label: "Providers" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/methodology", label: "Methodology" },
  { href: "/status", label: "Data status" },
  { href: "/help", label: "Help" },
];

/**
 * The footer line is the same on every plan (design 4.5), so it shows before meta answers or
 * when meta is unreachable; once meta is in, its lines are used as they are.
 */
export const FOOTER_FALLBACK: AttributionLine = {
  text: "Powered by CoinGecko API",
  href: "https://www.coingecko.com/en/api/",
  where: "footer",
};

export function footerLines(lines: readonly AttributionLine[] | null): AttributionLine[] {
  const footer = (lines ?? []).filter((line) => line.where === "footer");
  return footer.length > 0 ? footer : [FOOTER_FALLBACK];
}

export function Footer({
  lines,
  legalLinks,
  navLinks,
  notice,
}: {
  lines: readonly AttributionLine[] | null;
  legalLinks?: readonly FooterLink[];
  navLinks?: readonly FooterLink[];
  notice?: string;
}) {
  const hasExtras =
    notice !== undefined ||
    (navLinks !== undefined && navLinks.length > 0) ||
    (legalLinks !== undefined && legalLinks.length > 0);
  if (!hasExtras) {
    return (
      <footer className={styles["footer"]}>
        <div className={styles["inner"]}>
          {footerLines(lines).map((line) => (
            <AttributionMark key={`${line.text} ${line.href}`} line={line} />
          ))}
        </div>
      </footer>
    );
  }
  return (
    <footer className={styles["footer"]}>
      <div className={styles["stack"]}>
        {notice !== undefined ? <p className={styles["notice"]}>{notice}</p> : null}
        <div className={styles["bottom"]}>
          <nav className={styles["links"]} aria-label="Footer">
            {navLinks?.map((link) => (
              <Link key={link.href} href={link.href}>
                {link.label}
              </Link>
            ))}
            {legalLinks?.map((link) => (
              <Link key={link.href} href={link.href}>
                {link.label}
              </Link>
            ))}
          </nav>
          <div className={styles["attribution"]}>
            {footerLines(lines).map((line) => (
              <AttributionMark key={`${line.text} ${line.href}`} line={line} />
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
