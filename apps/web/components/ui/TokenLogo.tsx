import { IMAGE_HOSTS } from "../../lib/csp";
import styles from "./TokenLogo.module.css";

/** True when `url` is an https image on a host the CSP allows (img-src). */
export function isAllowedLogo(url: string | null): url is string {
  if (url === null) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.username === "" &&
      (IMAGE_HOSTS as readonly string[]).includes(parsed.origin)
    );
  } catch {
    return false;
  }
}

export interface TokenLogoProps {
  url: string | null;
  symbol: string | null;
  size?: 16 | 20 | 24 | 32;
}

/** A token's logo from an allowed host, or its initial in a circle; never another host. */
export function TokenLogo({ url, symbol, size = 20 }: TokenLogoProps) {
  if (!isAllowedLogo(url)) {
    return (
      <span className={`${styles["fallback"]} ${styles[`s${size}`]}`} aria-hidden="true">
        {(symbol ?? "?").charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    // biome-ignore lint/performance/noImgElement: next/image sets inline styles, which the CSP and the rules forbid.
    <img
      className={styles["logo"]}
      src={url}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
    />
  );
}
