import type { MetaView } from "@upb/core/contract/meta";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import styles from "./providers.module.css";

function lamportsToSol(raw: bigint | null): string {
  if (raw === null) return "—";
  const whole = raw / 1_000_000_000n;
  const frac = (raw % 1_000_000_000n).toString().padStart(9, "0").slice(0, 6);
  return `${whole.toString()}.${frac} SOL`;
}

export interface SystemStatusStripProps {
  readonly meta: MetaView | null;
  readonly hasError: boolean;
}

/** Compact live feed & Solana execution status strip merged into /providers#status. */
export function SystemStatusStrip({ meta, hasError }: SystemStatusStripProps) {
  const activeProviders = meta ? meta.providers.filter((p) => p.enabled).length : null;
  const marketFeedLabel =
    meta === null || meta.plan.state === "unresolved"
      ? "Checking…"
      : meta.plan.state === "resolved"
        ? "Live"
        : "Limited";
  const marketFeedNote =
    meta === null || meta.plan.state === "unresolved"
      ? "Checking real-time pricing feeds"
      : meta.plan.state === "resolved"
        ? "Real-time token prices & market feeds"
        : "Some price feeds are currently limited";

  return (
    <section
      id="status"
      className={styles["statusSection"]}
      aria-labelledby="system-status-heading"
    >
      <div className={styles["statusHead"]}>
        <div>
          <h2 id="system-status-heading" className={styles["sectionHeading"]}>
            Live system &amp; feed status
          </h2>
          <p className={styles["statusSub"]}>
            Live market feeds, venue availability, and Solana network execution status.
          </p>
        </div>
      </div>

      {hasError ? (
        <p className={styles["statusWarn"]} role="alert">
          Live service status is temporarily unavailable. Please try again in a moment.
        </p>
      ) : null}

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Market data</dt>
          <dd className={styles["statValueSm"]}>{marketFeedLabel}</dd>
          <dd className={styles["statNote"]}>{marketFeedNote}</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Active spot venues</dt>
          <dd className={styles["statValueSm"]}>
            {activeProviders === null ? "—" : `${activeProviders} / ${PROVIDER_PROFILES.length}`}
          </dd>
          <dd className={styles["statNote"]}>Quoting live on spot swaps</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Order execution</dt>
          <dd className={styles["statValueSm"]}>
            {meta === null ? "—" : meta.capabilities.orders ? "Ready" : "Unavailable"}
          </dd>
          <dd className={styles["statNote"]}>
            {meta?.capabilities.sender ? "Priority transaction landing" : "Standard Solana network"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>New token account rent</dt>
          <dd className={styles["statValueSm"]}>
            {lamportsToSol(meta?.rent["spl-token"] ?? null)}
          </dd>
          <dd className={styles["statNote"]}>
            Token-2022: {lamportsToSol(meta?.rent["token-2022"] ?? null)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
