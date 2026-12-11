"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { usePopover } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { CompassIcon, OPEN_INTRO_EVENT } from "./IntroButton";
import styles from "./Menu.module.css";

function Glyph({ children }: { children: ReactNode }) {
  return (
    <span className={styles["iconTile"]} aria-hidden="true">
      <svg
        className={styles["icon"]}
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </span>
  );
}

function RichLink({
  href,
  label,
  hint,
  icon,
  onSelect,
}: {
  href: string;
  label: string;
  hint: string;
  icon: ReactNode;
  onSelect: () => void;
}) {
  return (
    <Link
      role="menuitem"
      href={href}
      className={cx(styles["item"], styles["rich"])}
      onClick={onSelect}
    >
      <Glyph>{icon}</Glyph>
      <span className={styles["richText"]}>
        <span className={styles["richLabel"]}>{label}</span>
        <span className={styles["richHint"]}>{hint}</span>
      </span>
    </Link>
  );
}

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
          className={styles["caret"]}
          width="14"
          height="14"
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
                <button
                  type="button"
                  role="menuitem"
                  className={cx(styles["item"], styles["rich"], styles["mobileOnly"])}
                  onClick={() => {
                    close();
                    window.dispatchEvent(new Event(OPEN_INTRO_EVENT));
                  }}
                >
                  <span className={styles["iconTile"]} aria-hidden="true">
                    <CompassIcon className={styles["icon"]} />
                  </span>
                  <span className={styles["richText"]}>
                    <span className={styles["richLabel"]}>Intro</span>
                    <span className={styles["richHint"]}>Swapping in three steps</span>
                  </span>
                </button>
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
