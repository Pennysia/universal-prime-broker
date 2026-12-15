import Link from "next/link";
import styles from "./TrustSection.module.css";

export interface TrustSectionProps {
  readonly providerCount: number;
}

type TrustIconId = "compete" | "rankings" | "sign" | "fee";

function TrustIcon({ id }: { readonly id: TrustIconId }) {
  return (
    <svg
      className={styles["icon"]}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {id === "compete" ? (
        <>
          <path d="M4 7h16" />
          <path d="M4 12h12" />
          <path d="M4 17h8" />
        </>
      ) : id === "rankings" ? (
        <>
          <path d="M12 3l7 3v6c0 5-3.2 8-7 9-3.8-1-7-4-7-9V6l7-3z" />
          <path d="M9.5 12l1.8 1.8 3.5-3.6" />
        </>
      ) : id === "sign" ? (
        <>
          <path d="M12 17a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
          <path d="M7 11V8a5 5 0 0 1 10 0v3" />
          <rect x="5" y="11" width="14" height="9" rx="2" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M9 15l6-6" />
          <circle cx="9.5" cy="9.5" r="0.8" fill="currentColor" />
          <circle cx="14.5" cy="14.5" r="0.8" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

/** Editorial 4-column trust strip with 2px ink top rules, subtle icons, and verification links. */
export function TrustSection({ providerCount }: TrustSectionProps) {
  const items = [
    {
      icon: "compete" as const,
      title: "Every provider competes",
      body: `${providerCount} aggregators, AMMs, and RFQ market makers quote each swap live, ranked strictly by net output to your wallet.`,
      href: "/explore?tab=providers",
      linkLabel: "See the providers",
    },
    {
      icon: "rankings" as const,
      title: "Rankings aren't for sale",
      body: "No paid placements, boosts, or hidden spreads. Missing fees or stale market prices are shown explicitly — never guessed.",
      href: "/methodology",
      linkLabel: "Read the methodology",
    },
    {
      icon: "sign" as const,
      title: "Your wallet only signs",
      body: "We build, allowlist-check, and simulate every transaction on our server, and enforce your minimum output on-chain.",
      href: "/faq?topic=safety",
      linkLabel: "What is checked",
    },
    {
      icon: "fee" as const,
      title: "No Pennysia fee",
      body: "Pennysia adds zero markup to your swap. Provider fees are already inside the quoted output; beyond that you pay only network costs.",
      href: "/faq?topic=fees",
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
            <div className={styles["titleRow"]}>
              <TrustIcon id={item.icon} />
              <h3 className={styles["title"]}>{item.title}</h3>
            </div>
            <p className={styles["body"]}>{item.body}</p>
            <Link href={item.href} className={styles["link"]} prefetch={false}>
              <span>{item.linkLabel}</span>
              <span className={styles["chevron"]} aria-hidden="true">
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
