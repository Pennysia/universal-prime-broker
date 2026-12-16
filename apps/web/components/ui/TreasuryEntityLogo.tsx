"use client";

import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./TreasuryEntityLogo.module.css";
import {
  resolveTreasuryLogoPath,
  type TreasuryLogoInput,
  treasuryInitials,
} from "./treasury-logos";

export interface TreasuryEntityLogoProps extends TreasuryLogoInput {
  readonly size?: 20 | 24;
}

/** Self-hosted brand logo (or sovereign flag) for a public treasury entity with clean monogram fallback. */
export function TreasuryEntityLogo({
  entityType,
  name,
  symbol,
  country,
  size = 24,
}: TreasuryEntityLogoProps) {
  const [failed, setFailed] = useState(false);
  const resolved = resolveTreasuryLogoPath({ entityType, name, symbol, country });
  const sizeClass = size === 20 ? styles["s20"] : styles["s24"];

  if (resolved === null || failed) {
    return (
      <span className={cx(styles["fallback"], sizeClass)} aria-hidden="true">
        {treasuryInitials(name, symbol)}
      </span>
    );
  }

  return (
    <span className={cx(styles["wrap"], sizeClass)} aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles. */}
      <img
        src={resolved.src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        className={resolved.isFlag ? styles["flag"] : styles["img"]}
        onError={() => setFailed(true)}
      />
    </span>
  );
}
