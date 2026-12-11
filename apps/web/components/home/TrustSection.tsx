import Link from "next/link";
import styles from "./TrustSection.module.css";

export interface TrustSectionProps {
  readonly providerCount: number;
}

/** Editorial 4-column trust strip with 2px ink top rules. */
export function TrustSection({ providerCount }: TrustSectionProps) {
  const items = [
    {
      title: "Every provider competes",
      body: `${providerCount} aggregators, AMMs, and RFQ market makers quote each swap live, ranked strictly by net output to your wallet.`,
      href: "/providers",
      linkLabel: "See the providers",
    },
    {
      title: "Rankings aren't for sale",
      body: "No paid placements, boosts, or hidden spreads. Missing fees or stale market prices are shown explicitly — never guessed.",
      href: "/methodology",
      linkLabel: "Read the methodology",
    },
    {
      title: "Your wallet only signs",
      body: "We build, allowlist-check, and simulate every transaction on our server, and enforce your minimum output on-chain.",
      href: "/how-it-works#safety",
      linkLabel: "What is checked",
    },
    {
      title: "No Pennysia fee",
      body: "Pennysia adds zero markup to your swap. Provider fees are already inside the quoted output; beyond that you pay only network costs.",
      href: "/how-it-works#fees",
      linkLabel: "What you pay",
    },
  ] as const;

  return (
    <section className={styles["section"]} aria-labelledby="trust-heading">
      <h2 id="trust-heading" className={styles["heading"]}>
        Built to be relied on
      </h2>
      <ul className={styles["grid"]}>
        {items.map((item) => (
          <li key={item.title} className={styles["item"]}>
            <h3 className={styles["title"]}>{item.title}</h3>
            <p className={styles["body"]}>{item.body}</p>
            <Link href={item.href} className={styles["link"]} prefetch={false}>
              {item.linkLabel}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
