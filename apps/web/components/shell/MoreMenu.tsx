"use client";

import Link from "next/link";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { BrandMenuRichLink as RichLink } from "./BrandMenuItem";
import menuStyles from "./Menu.module.css";
import navStyles from "./PrimaryNav.module.css";

const MORE_ROUTE_RE =
  /^\/(markets|news|swap|perps|report|compare|providers|how-it-works|methodology|status|help|terms|privacy)(\/|$)/;

export interface MoreMenuProps {
  readonly pathname?: string | null;
  /** Render as a bottom-footer tab whose menu opens upward (mobile/tablet). */
  readonly bottom?: boolean;
  /** Opens the dropdown immediately (used in unit tests). */
  readonly initialOpen?: boolean;
}

function isMoreRoute(pathname: string | null | undefined): boolean {
  return Boolean(pathname && MORE_ROUTE_RE.test(pathname));
}

/**
 * Topbar & bottom-footer "More" dropdown housing the four-column Pennysia navigation menu
 * (Explore including Markets & News, Learn, Data, and Help and community) plus promise bar.
 */
export function MoreMenu({ pathname, bottom = false, initialOpen = false }: MoreMenuProps = {}) {
  const { open, setOpen, toggle, ref, hoverProps } = usePopover({ hover: !bottom });
  const shown = open || initialOpen;
  const presence = usePresence(shown);
  const isActive = isMoreRoute(pathname);
  const close = () => setOpen(false);
  const iconSize = bottom ? 19 : 15;
  const chevSize = bottom ? 10 : 12;

  return (
    <div
      className={cx(navStyles["anchor"], bottom && navStyles["anchorBottom"])}
      ref={ref}
      {...hoverProps}
    >
      <button
        type="button"
        className={cx(
          navStyles["dropBtn"],
          bottom && navStyles["tabItem"],
          isActive && navStyles["linkOn"],
          shown && navStyles["dropBtnOpen"],
        )}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-label="More"
        onClick={toggle}
      >
        {bottom ? (
          <span className={navStyles["navIcon"]} aria-hidden="true">
            <svg
              width={iconSize}
              height={iconSize}
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </span>
        ) : null}
        <span className={navStyles["labelRow"]}>
          <span className={navStyles["navLabel"]}>More</span>
          <svg
            className={cx(
              navStyles["chev"],
              bottom && navStyles["chevSm"],
              shown && navStyles["chevOpen"],
            )}
            width={chevSize}
            height={chevSize}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>

      {presence.mounted ? (
        <div
          className={cx(
            menuStyles["menu"],
            bottom ? menuStyles["menuMoreBottom"] : menuStyles["menuMore"],
          )}
          role="menu"
          aria-label="More"
          data-dropdown={bottom ? "up" : "down"}
          data-state={presence.state}
        >
          <div className={cx(menuStyles["cols"], menuStyles["cols4"])}>
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Explore</legend>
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
                  href="/news"
                  label="News"
                  hint="Live crypto headlines and market briefings"
                  icon={
                    <path d="M5 5h11a1 1 0 0 1 1 1v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1zm12 4h2a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2M8 9h5M8 13h5M8 17h3" />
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
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Learn</legend>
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
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Data</legend>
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
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Help and community</legend>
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
          <div className={menuStyles["foot"]}>
            <span>No Pennysia fee. Rankings aren&apos;t for sale.</span>
            <Link href="/how-it-works" className={menuStyles["footLink"]} onClick={close}>
              How offers are ranked
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
