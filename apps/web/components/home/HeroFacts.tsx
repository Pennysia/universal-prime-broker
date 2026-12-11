import Link from "next/link";
import { formatCompact } from "../../lib/market/catalog";
import styles from "./HeroFacts.module.css";

export interface HeroFactsProps {
  readonly tokenCount: number;
  readonly providerCount: number;
  readonly volume24h: number | null;
}

/** Centered single-line facts strip separated by 1px × 32px vertical hairlines. */
export function HeroFacts({ tokenCount, providerCount, volume24h }: HeroFactsProps) {
  const facts = [
    {
      value: tokenCount.toLocaleString("en-US"),
      label: "tokens to swap",
      href: "/category/tokens",
    },
    {
      value: providerCount.toLocaleString("en-US"),
      label: "liquidity sources",
      href: "/providers",
    },
    { value: formatCompact(volume24h), label: "24h volume", href: "/methodology" },
    { value: "0%", label: "Pennysia fee", href: "/how-it-works#fees" },
    { value: "Instant", label: "fill-quality audit", href: "/report" },
  ] as const;

  return (
    <ul className={styles["facts"]} aria-label="Pennysia in numbers">
      {facts.map((fact) => (
        <li key={fact.label} className={styles["fact"]}>
          <Link href={fact.href} className={styles["link"]} prefetch={false}>
            <span className={styles["value"]}>{fact.value}</span>
            <span className={styles["label"]}>{fact.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
