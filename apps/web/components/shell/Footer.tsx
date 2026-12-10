import type { AttributionLine } from "@upb/core/contract/meta";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./Footer.module.css";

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

export function Footer({ lines }: { lines: readonly AttributionLine[] | null }) {
  return (
    <footer className={styles["footer"]}>
      <div className={styles["inner"]}>
        {footerLines(lines).map((line) => (
          <ExternalLink key={`${line.text} ${line.href}`} href={line.href}>
            {line.text}
          </ExternalLink>
        ))}
      </div>
    </footer>
  );
}
