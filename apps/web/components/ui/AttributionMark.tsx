import type { AttributionLine } from "@upb/core/contract/meta";
import styles from "./AttributionMark.module.css";
import { ExternalLink } from "./ExternalLink";

interface Mark {
  /** The line's link starts with this. */
  prefix: string;
  src: string;
  alt: string;
  /** Written next to the logo, as CoinGecko's Attribution Guide asks. */
  lead: string;
  width: number;
  height: number;
}

/**
 * The official logos (public/brand, unaltered from CoinGecko's Brand Kit), most specific link
 * first: the CoinGecko API page before coingecko.com.
 */
const MARKS: readonly Mark[] = [
  {
    prefix: "https://www.coingecko.com/en/api",
    src: "/brand/coingecko-api.svg",
    alt: "CoinGecko API",
    lead: "Data powered by",
    width: 1000,
    height: 182,
  },
  {
    prefix: "https://www.geckoterminal.com",
    src: "/brand/geckoterminal.svg",
    alt: "GeckoTerminal",
    lead: "On-chain data provided by",
    width: 1002,
    height: 191,
  },
  {
    prefix: "https://www.coingecko.com",
    src: "/brand/coingecko.svg",
    alt: "CoinGecko",
    lead: "Price data provided by",
    width: 1000,
    height: 219,
  },
];

/** The logo for an attribution link, or null when the link is not one of CoinGecko's. */
export function markFor(href: string | null): Mark | null {
  if (href === null) return null;
  return MARKS.find((mark) => href.startsWith(mark.prefix)) ?? null;
}

/** One attribution: the lead text and the linked logo, or the plain text link otherwise. */
export function AttributionMark({ line }: { line: AttributionLine }) {
  const mark = markFor(line.href);
  if (mark === null) return <ExternalLink href={line.href}>{line.text}</ExternalLink>;
  return (
    <span className={styles["mark"]}>
      <span>{mark.lead}</span>
      <ExternalLink href={line.href} title={line.text}>
        {/* biome-ignore lint/performance/noImgElement: next/image writes an inline style, which the nonce CSP refuses; this is a small static SVG. */}
        <img
          className={styles["logo"]}
          src={mark.src}
          alt={mark.alt}
          width={mark.width}
          height={mark.height}
        />
      </ExternalLink>
    </span>
  );
}
