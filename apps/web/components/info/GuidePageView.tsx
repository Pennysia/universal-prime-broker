"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PERPS_VENUE_META } from "../../lib/providers/perps-meta";
import { cx } from "../../lib/ui/cx";
import { CategoryMenu } from "../home/MarketTools";
import { setHeaderSuppressed } from "../shell/useHeaderScroll";
import styles from "./GuidePage.module.css";
import { GUIDE_TABS, type GuideTabId, GuideTabPanel, resolveGuideTab } from "./GuideSections";

export interface GuidePageViewProps {
  readonly initialTab?: GuideTabId;
}

/** Full-width Guide & FAQ matching Pennysia's Explore and Providers theme and sticky capsule tabs. */
export function GuidePageView({ initialTab = "overview" }: GuidePageViewProps = {}) {
  const [tab, setTab] = useState<GuideTabId>(initialTab);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);

  const spotCount = PROVIDER_PROFILES.length;
  const perpsCount = PERPS_VENUE_META.length;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncFromUrl = () => {
      if (window.location.search.length > 1 || window.location.hash.length > 1) {
        setTab(resolveGuideTab(window.location.search, window.location.hash));
      }
    };
    syncFromUrl();
    window.addEventListener("hashchange", syncFromUrl);
    return () => window.removeEventListener("hashchange", syncFromUrl);
  }, []);

  useEffect(() => {
    let frame = 0;
    const syncStuck = () => {
      frame = 0;
      const el = sentinelRef.current;
      if (!el) return;
      const nextStuck = el.getBoundingClientRect().top <= 0;
      setStuck(nextStuck);
      setHeaderSuppressed(nextStuck);
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(syncStuck);
    };
    syncStuck();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
      setHeaderSuppressed(false);
    };
  }, []);

  const selectTab = (next: GuideTabId) => {
    setTab(next);
    if (typeof window === "undefined") return;
    const nextUrl = next === "overview" ? "/how-it-works" : `/how-it-works?tab=${next}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  };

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

      <div ref={sentinelRef} className={styles["stickySentinel"]} aria-hidden="true" />
      <div
        className={cx(styles["stickyBar"], stuck && styles["stickyBarStuck"])}
        data-stuck={stuck ? "true" : undefined}
      >
        <div className={styles["barLeft"]}>
          <CategoryMenu options={GUIDE_TABS} value={tab} onChange={selectTab} />
          <fieldset className={styles["tabCapsules"]} aria-label="Guide sections">
            {GUIDE_TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={cx(styles["tabCapsule"], active && styles["tabCapsuleActive"])}
                  onClick={() => selectTab(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </fieldset>
        </div>

        <nav className={styles["barLinks"]} aria-label="Related links">
          <Link href="/providers">Providers &amp; Status</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
        </nav>
      </div>

      <GuideTabPanel tab={tab} spotCount={spotCount} perpsCount={perpsCount} />

      <p className={styles["footNote"]}>
        Need live feed status or venue details?{" "}
        <Link href="/providers">Providers &amp; Status</Link> ·{" "}
        <Link href="/report">Fill Report</Link>
      </p>
    </article>
  );
}
