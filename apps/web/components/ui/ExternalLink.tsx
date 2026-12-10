import type { ReactNode } from "react";
import { isSafeHref } from "../../lib/ui/links";
import styles from "./ExternalLink.module.css";

export interface ExternalLinkProps {
  /** An https URL; anything else (or null) renders the text without a link. */
  href: string | null;
  title?: string;
  children: ReactNode;
}

/** A link that leaves the app: new tab, no opener, no referrer. */
export function ExternalLink({ href, title, children }: ExternalLinkProps) {
  if (href === null || !isSafeHref(href)) return <span title={title}>{children}</span>;
  return (
    <a
      className={styles["link"]}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
    >
      {children}
    </a>
  );
}
