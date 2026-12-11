"use client";

import { useId } from "react";
import styles from "./Wallet.module.css";

function addressHash(address: string): number {
  let hash = 0;
  for (const ch of address) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  }
  return hash;
}

/** Deterministic pure-SVG wallet avatar derived from the Solana address (zero inline styles). */
export function Avatar({ address, size = 36 }: { address: string; size?: number }) {
  const uid = useId().replaceAll(":", "");
  const gradId = `av-grad-${uid}`;
  const clipId = `av-clip-${uid}`;
  const hash = addressHash(address);
  const stop = (shift: number) => `hsl(${(hash >>> shift) % 360} 70% 55%)`;

  return (
    <svg
      className={styles["avatar"]}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={gradId} cx="30%" cy="25%" r="90%">
          <stop offset="0%" stopColor={stop(0)} />
          <stop offset="55%" stopColor={stop(9)} />
          <stop offset="100%" stopColor={stop(18)} />
        </radialGradient>
        <clipPath id={clipId}>
          <circle cx="16" cy="16" r="16" />
        </clipPath>
      </defs>
      <circle cx="16" cy="16" r="16" fill={`url(#${gradId})`} />
      <g className={styles["avatarSilhouette"]} clipPath={`url(#${clipId})`}>
        <circle cx="16" cy="12.5" r="5.2" />
        <ellipse cx="16" cy="29" rx="10" ry="8.5" />
      </g>
    </svg>
  );
}
