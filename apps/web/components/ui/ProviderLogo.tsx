import type { ProviderId } from "@upb/core/model/offer";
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

export interface ProviderLogoProps {
  provider: ProviderId;
  label: string;
}

/** 20x20 self-hosted provider mark with a monochrome letter fallback. */
export function ProviderLogo({ provider, label }: ProviderLogoProps) {
  if (!KNOWN_LOGOS.has(provider)) {
    return (
      <span className={styles["fallback"]} aria-hidden="true">
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    // Plain <img>: next/image injects inline styles forbidden by our strict nonce CSP.
    // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
    <img
      className={styles["logo"]}
      src={`/brand/sources/${provider}.png`}
      alt=""
      width={20}
      height={20}
    />
  );
}
