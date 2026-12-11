"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Menu.module.css";

export function BrandMenuGlyph({ children }: { children: ReactNode }) {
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

export interface BrandMenuRichLinkProps {
  readonly href: string;
  readonly label: string;
  readonly hint: string;
  readonly icon: ReactNode;
  readonly onSelect: () => void;
}

export function BrandMenuRichLink({ href, label, hint, icon, onSelect }: BrandMenuRichLinkProps) {
  return (
    <Link
      role="menuitem"
      href={href}
      className={cx(styles["item"], styles["rich"])}
      onClick={onSelect}
    >
      <BrandMenuGlyph>{icon}</BrandMenuGlyph>
      <span className={styles["richText"]}>
        <span className={styles["richLabel"]}>{label}</span>
        <span className={styles["richHint"]}>{hint}</span>
      </span>
    </Link>
  );
}
