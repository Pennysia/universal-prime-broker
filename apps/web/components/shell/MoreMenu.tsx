"use client";

import Link from "next/link";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { BrandMenuRichLink as RichLink } from "./BrandMenuItem";
import menuStyles from "./Menu.module.css";
import navStyles from "./PrimaryNav.module.css";

const MORE_ROUTE_RE =
  /^\/(markets|screener|news|swap|perps|report|compare|providers|how-it-works|methodology|status|help|terms|privacy)(\/|$)/;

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
 * Compact two-column "More" dropdown (Trade + Research & Info) for desktop topbar and mobile bar.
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
          <div className={cx(menuStyles["cols"], menuStyles["cols2"])}>
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Trade</legend>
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
                  hint="Perpetual futures across 8 venues"
                  icon={<path d="M3 17l6-6 4 4 8-8M15 7h6v6" />}
                  onSelect={close}
                />
                <RichLink
                  href="/screener"
                  label="Screener"
                  hint="Filter Solana pools & 200+ tokens"
                  icon={<path d="M3 5h18l-7 8v6l-4-2v-4z" />}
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
              </fieldset>
            </div>
            <div className={menuStyles["col"]}>
              <fieldset className={menuStyles["group"]}>
                <legend className={menuStyles["groupLabel"]}>Research &amp; Info</legend>
                <RichLink
                  href="/markets"
                  label="Markets & News"
                  hint="Market health, breadth & live headlines"
                  icon={
                    <>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                    </>
                  }
                  onSelect={close}
                />
                <RichLink
                  href="/compare"
                  label="Compare"
                  hint="Compare up to four tokens side by side"
                  icon={<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />}
                  onSelect={close}
                />
                <RichLink
                  href="/providers"
                  label="Providers & Status"
                  hint="Venues, live quoting & feed health"
                  icon={<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />}
                  onSelect={close}
                />
                <RichLink
                  href="/how-it-works"
                  label="Guide & FAQ"
                  hint="Safety, fees, methodology & help"
                  icon={
                    <>
                      <circle cx="12" cy="12" r="9" />
                      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
                    </>
                  }
                  onSelect={close}
                />
              </fieldset>
            </div>
          </div>
          <div className={menuStyles["foot"]}>
            <span>0% Pennysia fee. Rankings aren&apos;t for sale.</span>
            <Link href="/how-it-works#fees" className={menuStyles["footLink"]} onClick={close}>
              Safety &amp; fees
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
