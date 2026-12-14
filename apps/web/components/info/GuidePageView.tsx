"use client";

import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import styles from "./GuidePage.module.css";
import { GuideStackedSections } from "./GuideSections";

/** Full-width vertically stacked Guide & FAQ matching Pennysia's surface and hairline theme. */
export function GuidePageView() {
  const spotCount = PROVIDER_PROFILES.length;
  const perpsCount = PERPS_VENUE_META.length;

  return (
    <article className={styles["page"]}>
      <header className={styles["header"]}>
        <h1>Guide &amp; FAQ</h1>
        <p className={styles["lede"]}>
          How Pennysia routes across {spotCount} spot sources and {perpsCount} perpetual venues,
          enforces your minimum output on-chain, and audits fills with zero platform markup.
        </p>
      </header>

      <dl className={styles["stats"]}>
        <div className={styles["stat"]}>
          <dt>Pennysia fee</dt>
          <dd className={cx(styles["statValue"], styles["statPos"])}>0%</dd>
          <dd className={styles["statNote"]}>Zero platform markup on spot &amp; perps</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Spot sources</dt>
          <dd className={styles["statValue"]}>{spotCount}</dd>
          <dd className={styles["statNote"]}>Aggregators, direct AMMs &amp; RFQ makers</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Perps venues</dt>
          <dd className={styles["statValue"]}>{perpsCount}</dd>
          <dd className={styles["statNote"]}>Solana-native &amp; omnichain CLOBs</dd>
        </div>
        <div className={styles["stat"]}>
          <dt>Provider fee cap</dt>
          <dd className={styles["statValue"]}>&le; 1%</dd>
          <dd className={styles["statNote"]}>Enforced on-chain with pre-sign simulation</dd>
        </div>
      </dl>

      <GuideStackedSections spotCount={spotCount} perpsCount={perpsCount} />
    </article>
  );
}
