"use client";

import Link from "next/link";
import { usePopover } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { BrandMenuRichLink as RichLink } from "./BrandMenuItem";
import styles from "./Menu.module.css";

const PENNYSIA_MARK_PATH =
  "M276.1 351.3C276.1 391.2 243.8 423.5 203.9 423.5C164 423.5 131.7 391.2 131.7 351.3V282H160.6V351.3C160.6 375.2 180 394.6 203.9 394.6C227.8 394.6 247.2 375.2 247.2 351.3V166.5H276.1V351.3ZM102.8 279.1C94.9 279.1 88.4 272.6 88.4 264.7C88.4 256.7 94.9 250.2 102.8 250.2H244.3V279.1H102.8ZM160.6 105.8V247.3H131.7V105.8C131.7 97.9 138.2 91.4 146.1 91.4C154.1 91.4 160.6 97.9 160.6 105.8ZM99.9 163.6C92 163.6 85.5 157.1 85.5 149.1C85.5 141.2 92 134.7 99.9 134.7H348.3C388.2 134.7 420.5 167 420.5 206.9C420.5 246.8 388.2 279.1 348.3 279.1H279V250.2H348.3C372.2 250.2 391.6 230.8 391.6 206.9C391.6 183 372.2 163.6 348.3 163.6H99.9ZM247.2 102.9C247.2 95 253.7 88.5 261.7 88.5C269.6 88.5 276.1 95 276.1 102.9V131.8H247.2V102.9Z";

/**
 * The Pennysia logo as a four-column navigation menu: Explore, Learn, Data, and Help and community,
 * with the platform promise bar along the bottom.
 */
export function BrandMenu() {
  const { open, setOpen, toggle, ref } = usePopover();
  const close = () => setOpen(false);
  return (
    <div className={styles["anchor"]} ref={ref}>
      <button
        type="button"
        className={styles["brandBtn"]}
        aria-label="Pennysia menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        {/* Plain <img>: next/image emits inline styles blocked by our strict nonce CSP. */}
        {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
        <img
          className={styles["logoLight"]}
          src="/brand/logo-on-light.svg"
          alt="Pennysia"
          width={117}
          height={28}
        />
        {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
        <img
          className={styles["logoDark"]}
          src="/brand/logo-on-dark.svg"
          alt="Pennysia"
          width={117}
          height={28}
        />
        <svg
          className={styles["logoMarkMobile"]}
          width="28"
          height="28"
          viewBox="80 84 350 348"
          aria-hidden="true"
        >
          <path d={PENNYSIA_MARK_PATH} fill="currentColor" />
        </svg>
        <svg
          className={styles["caret"]}
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div className={cx(styles["menu"], styles["menuLeft"])} role="menu" aria-label="Pennysia">
          <div className={cx(styles["cols"], styles["cols4"])}>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Explore</legend>
                <RichLink
                  href="/"
                  label="Home"
                  hint="Trending tokens and today's market"
                  icon={<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />}
                  onSelect={close}
                />
                <RichLink
                  href="/markets"
                  label="Markets"
                  hint="Macro, sentiment, news & 200+ Solana assets"
                  icon={
                    <>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/swap"
                  label="Swap"
                  hint="Best-price Solana spot swaps"
                  icon={<path d="M7 7h11l-3-3M17 17H6l3 3" />}
                  onSelect={close}
                />
                <RichLink
                  href="/perps"
                  label="Perps"
                  hint="Perpetual futures markets"
                  icon={<path d="M3 17l6-6 4 4 8-8M15 7h6v6" />}
                  onSelect={close}
                />
                <RichLink
                  href="/report"
                  label="Fill Report"
                  hint="Audit past swap execution"
                  icon={
                    <>
                      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
                      <path d="M9 8h6M9 12h6" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/compare"
                  label="Compare"
                  hint="Up to four tokens side by side"
                  icon={<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />}
                  onSelect={close}
                />
                <RichLink
                  href="/providers"
                  label="Providers"
                  hint="Every exchange and aggregator we ask"
                  icon={
                    <>
                      <rect x="3" y="4" width="7" height="7" rx="1.5" />
                      <rect x="14" y="4" width="7" height="7" rx="1.5" />
                      <rect x="3" y="14" width="7" height="7" rx="1.5" />
                      <rect x="14" y="14" width="7" height="7" rx="1.5" />
                    </>
                  }
                  onSelect={close}
                />
              </fieldset>
            </div>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Learn</legend>
                <RichLink
                  href="/how-it-works#safety"
                  label="Safety"
                  hint="What's checked before you sign"
                  icon={<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z" />}
                  onSelect={close}
                />
                <RichLink
                  href="/how-it-works#fees"
                  label="Fees"
                  hint="What an order costs you"
                  icon={
                    <>
                      <path d="M20 12l-8 8-8-8V4h8z" />
                      <circle cx="8" cy="8" r="1.2" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/how-it-works"
                  label="How it works"
                  hint="Quotes, ranking, and settlement"
                  icon={
                    <>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M12 11v5M12 8h.01" />
                    </>
                  }
                  onSelect={close}
                />
              </fieldset>
            </div>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Data</legend>
                <RichLink
                  href="/methodology"
                  label="Data and methodology"
                  hint="Where every number comes from"
                  icon={
                    <>
                      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" />
                      <path d="M7.5 15h9" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/status"
                  label="Data status"
                  hint="How fresh each data feed is"
                  icon={<path d="M3 12h4l3-7 4 14 3-7h4" />}
                  onSelect={close}
                />
              </fieldset>
            </div>
            <div className={styles["col"]}>
              <fieldset className={styles["group"]}>
                <legend className={styles["groupLabel"]}>Help and community</legend>
                <RichLink
                  href="/help"
                  label="Help and contact"
                  hint="Answers, and how to reach us"
                  icon={
                    <>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/terms"
                  label="Terms of Use"
                  hint="Non-custodial service terms"
                  icon={
                    <>
                      <path d="M8 3h8l4 4v13a1 1 0 0 1-1 1H8a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" />
                      <path d="M9 11h7M9 15h5" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/privacy"
                  label="Privacy Notice"
                  hint="Storage and third-party feeds"
                  icon={
                    <>
                      <rect x="4" y="11" width="16" height="10" rx="2" />
                      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                    </>
                  }
                  onSelect={close}
                />
              </fieldset>
            </div>
          </div>
          <div className={styles["foot"]}>
            <span>No Pennysia fee. Rankings aren&apos;t for sale.</span>
            <Link href="/how-it-works" className={styles["footLink"]} onClick={close}>
              How offers are ranked
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
