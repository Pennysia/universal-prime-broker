import type { MetaView } from "@upb/core/contract/meta";
import Link from "next/link";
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

/** Compact live feed & RPC status strip merged into /providers#status. */
export function SystemStatusStrip({ meta, hasError }: SystemStatusStripProps) {
  const activeProviders = meta ? meta.providers.filter((p) => p.enabled).length : null;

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
            Real-time CoinGecko tier, Solana RPC rent, and order execution readiness.
          </p>
        </div>
        <Link href="/admin" className={styles["adminLink"]}>
          Admin Console &rarr;
        </Link>
      </div>

      {hasError ? (
        <p className={styles["statusWarn"]} role="alert">
          The API service is not responding right now. Live provider and feed status cannot be
          confirmed.
        </p>
      ) : null}

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>CoinGecko plan</dt>
          <dd className={styles["statValueSm"]}>{meta?.plan.label ?? "Checking…"}</dd>
          <dd className={styles["statNote"]}>
            {meta ? `${meta.plan.state} · ${meta.plan.precision}` : "Live tier from /api/v1/meta"}
          </dd>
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
            {meta?.capabilities.sender ? "Fast-lane sender enabled" : "Standard Solana RPC"}
          </dd>
        </div>
        <div className={styles["stat"]}>
          <dt>SPL account rent</dt>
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
