import type { AttributionLine } from "@upb/core/contract/meta";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./ReportAttribution.module.css";

/** The attribution line under the cards and under the table. */
export function ReportAttribution({ links }: { links: readonly AttributionLine[] }) {
  if (links.length === 0) return null;
  return (
    <p className={styles["line"]}>
      {links.map((link) => (
        <ExternalLink key={link.text} href={link.href}>
          {link.text}
        </ExternalLink>
      ))}
    </p>
  );
}
