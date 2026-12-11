import type { ProviderId } from "@upb/core/model/offer";
import { cx } from "../../lib/ui/cx";
import styles from "./ProviderLogo.module.css";

const KNOWN_LOGOS: ReadonlySet<ProviderId> = new Set([
  "jupiter",
  "raptor",
  "raydium",
  "zerox",
  "titan",
  "okx",
  "dflow",
  "bitget",
  "binance",
  "hashflow",
  "liquidmesh",
]);

/** Dark-mark icons sit on a light tile in dark mode so they stay legible. */
const DARK_MARKS: ReadonlySet<ProviderId> = new Set(["hashflow"]);

export interface ProviderLogoProps {
  provider: ProviderId;
  label: string;
  size?: 20 | 22 | 32 | 40 | 48;
}

/** Self-hosted provider mark with a monochrome letter fallback. */
export function ProviderLogo({ provider, label, size = 20 }: ProviderLogoProps) {
  const sizeClass = styles[`s${size}`];
  if (!KNOWN_LOGOS.has(provider)) {
    return (
      <span className={cx(styles["fallback"], sizeClass)} aria-hidden="true">
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    // Plain <img>: next/image injects inline styles forbidden by our strict nonce CSP.
    // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
    <img
      className={cx(styles["logo"], sizeClass, DARK_MARKS.has(provider) && styles["darkMark"])}
      src={`/brand/sources/${provider}.png`}
      alt=""
      width={size}
      height={size}
    />
  );
}
