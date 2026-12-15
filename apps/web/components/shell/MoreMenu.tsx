"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePopover, usePresence } from "../../lib/trade/use-popover";
import { cx } from "../../lib/ui/cx";
import { useSheetDrag } from "../wallet/use-sheet-drag";
import { BrandMenuRichLink as RichLink } from "./BrandMenuItem";
import menuStyles from "./Menu.module.css";
import navStyles from "./PrimaryNav.module.css";

const MORE_ROUTE_RE =
  /^\/(ranking|markets|screener|news|perps|compare|providers|faq|how-it-works|methodology|status|help|terms|privacy)(\/|$)/;

export interface MoreMenuProps {
  readonly pathname?: string | null;
  /** Render as a bottom-footer tab whose menu opens as a draggable modal/bottom sheet. */
  readonly bottom?: boolean;
  /** Opens the menu immediately (used in unit tests). */
  readonly initialOpen?: boolean;
}

function isMoreRoute(pathname: string | null | undefined): boolean {
  return Boolean(pathname && MORE_ROUTE_RE.test(pathname));
}

function MoreMenuSections({
  singleColumn,
  onSelect,
}: {
  readonly singleColumn: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <div
      className={cx(menuStyles["cols"], singleColumn ? menuStyles["cols1"] : menuStyles["cols2"])}
    >
      <div className={menuStyles["col"]}>
        <fieldset className={menuStyles["group"]}>
          <legend className={menuStyles["groupLabel"]}>Trade</legend>
          <RichLink
            href="/perps"
            label="Perps"
            hint="Perpetual futures across 10 venues"
            icon={<path d="M3 17l6-6 4 4 8-8M15 7h6v6" />}
            onSelect={onSelect}
          />
          <RichLink
            href="/screener"
            label="Screener"
            hint="Filter Solana pools & 500+ tokens"
            icon={<path d="M3 5h18l-7 8v6l-4-2v-4z" />}
            onSelect={onSelect}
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
            onSelect={onSelect}
          />
          <RichLink
            href="/compare"
            label="Compare"
            hint="Compare up to four tokens side by side"
            icon={<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />}
            onSelect={onSelect}
          />
          <RichLink
            href="/faq"
            label="FAQ"
            hint="Safety, fees, methodology & help"
            icon={
              <>
                <circle cx="12" cy="12" r="9" />
                <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" />
              </>
            }
            onSelect={onSelect}
          />
        </fieldset>
      </div>
    </div>
  );
}

/**
 * Compact two-column "More" dropdown for desktop topbar, and single-column draggable modal/bottom
 * sheet (matching Sign-in & Deposit sheet behavior) when rendered in the mobile/tablet footer bar.
 */
export function MoreMenu({ pathname, bottom = false, initialOpen = false }: MoreMenuProps = {}) {
  const popover = usePopover({ hover: !bottom });
  const [sheetOpen, setSheetOpen] = useState(false);
  const open = bottom ? sheetOpen : popover.open;
  const shown = open || initialOpen;
  const presence = usePresence(shown, bottom ? 240 : 180);
  const isActive = isMoreRoute(pathname);
  const close = () => {
    if (bottom) setSheetOpen(false);
    else popover.setOpen(false);
  };
  const toggle = () => {
    if (bottom) setSheetOpen((prev) => !prev);
    else popover.toggle();
  };
  const iconSize = bottom ? 22 : 15;
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useSheetDrag(sheetRef, bottom && presence.mounted && presence.state === "open", close);

  useEffect(() => {
    if (!bottom || !presence.mounted || presence.state !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSheetOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bottom, presence.mounted, presence.state]);

  const footerSheet =
    bottom && presence.mounted ? (
      // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener and Close button handle keyboard dismissal.
      // biome-ignore lint/a11y/noStaticElementInteractions: Backdrop click dismisses modal when clicking outside the sheet.
      <div
        className={menuStyles["sheetBackdrop"]}
        data-state={presence.state}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <div
          ref={sheetRef}
          className={menuStyles["sheetCard"]}
          data-state={presence.state}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <span className={menuStyles["sheetHandle"]} aria-hidden="true" />
          <div className={menuStyles["sheetHead"]}>
            <h2 id={titleId} className={menuStyles["sheetTitle"]}>
              More
            </h2>
            <button
              type="button"
              className={menuStyles["sheetClose"]}
              aria-label="Close"
              onClick={close}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <div className={menuStyles["sheetBody"]}>
            <MoreMenuSections singleColumn onSelect={close} />
          </div>

          <div className={menuStyles["sheetFoot"]}>
            <span>0% Pennysia fee. Rankings aren&apos;t for sale.</span>
            <Link href="/faq?topic=fees" className={menuStyles["footLink"]} onClick={close}>
              Safety &amp; fees
            </Link>
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div
      className={cx(navStyles["anchor"], bottom && navStyles["anchorBottom"])}
      ref={bottom ? undefined : popover.ref}
      {...(bottom ? {} : popover.hoverProps)}
    >
      <button
        type="button"
        className={cx(
          navStyles["dropBtn"],
          bottom && navStyles["tabItem"],
          isActive && navStyles["linkOn"],
          shown && navStyles["dropBtnOpen"],
        )}
        aria-haspopup={bottom ? "dialog" : "menu"}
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
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </span>
        ) : null}
        <span className={navStyles["labelRow"]}>
          <span className={navStyles["navLabel"]}>More</span>
          {!bottom ? (
            <svg
              className={cx(navStyles["chev"], shown && navStyles["chevOpen"])}
              width="12"
              height="12"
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
          ) : null}
        </span>
      </button>

      {!bottom && presence.mounted ? (
        <div
          className={cx(menuStyles["menu"], menuStyles["menuMore"])}
          role="menu"
          aria-label="More"
          data-dropdown="down"
          data-state={presence.state}
        >
          <MoreMenuSections singleColumn={false} onSelect={close} />
          <div className={menuStyles["foot"]}>
            <span>0% Pennysia fee. Rankings aren&apos;t for sale.</span>
            <Link href="/faq?topic=fees" className={menuStyles["footLink"]} onClick={close}>
              Safety &amp; fees
            </Link>
          </div>
        </div>
      ) : null}

      {footerSheet !== null
        ? typeof document !== "undefined"
          ? createPortal(footerSheet, document.body)
          : footerSheet
        : null}
    </div>
  );
}
