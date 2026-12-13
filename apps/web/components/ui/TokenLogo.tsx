import { IMAGE_HOSTS } from "../../lib/csp";
import styles from "./TokenLogo.module.css";

/** Mints with a self-hosted PNG asset under `apps/web/public/tokens/<mint>.png`. */
export const LOCAL_TOKEN_LOGOS: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112", // SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", // JUP
  "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", // BONK
  "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", // WIF
  "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", // JTO
  "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", // PYTH
  "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", // RAY
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
]);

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
  /** Optional mint address: serves the self-hosted PNG when present in LOCAL_TOKEN_LOGOS. */
  mint?: string | null;
  size?: 16 | 18 | 20 | 22 | 24 | 28 | 32 | 40 | 44;
}

/** A token's self-hosted logo or allowed-host logo, or its initial in a circle. */
export function TokenLogo({ url, symbol, mint = null, size = 20 }: TokenLogoProps) {
  const localSrc = mint !== null && LOCAL_TOKEN_LOGOS.has(mint) ? `/tokens/${mint}.png` : null;
  const src = localSrc ?? (isAllowedLogo(url) ? url : null);
  if (src === null) {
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
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy={localSrc === null ? "no-referrer" : undefined}
    />
  );
}
