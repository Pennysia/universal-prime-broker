import type { ProviderId } from "@upb/core/model/offer";
import { cx } from "../../lib/ui/cx";
import styles from "./ProviderLogo.module.css";

/** Maps each spot provider ID to its self-hosted PNG basename under `/brand/sources/`. */
export const PROVIDER_LOGO_FILE: Readonly<Partial<Record<ProviderId, string>>> = {
  jupiter: "jupiter",
  jupiterz: "jupiter",
  raptor: "raptor",
  raydium: "raydium",
  raydium_cpmm: "raydium",
  raydium_amm: "raydium",
  raydium_clmm: "raydium",
  launchlab: "raydium",
  zerox: "zerox",
  titan: "titan",
  okx: "okx",
  dflow: "dflow",
  bitget: "bitget",
  binance: "binance",
  hashflow: "hashflow",
  liquidmesh: "liquidmesh",
  oneinch: "oneinch",
  delora: "delora",
  sunrise: "sunrise",
  lifi: "lifi",
  relay: "relay",
  debridge: "debridge",
  rubic: "rubic",
  rango: "rango",
  rocketx: "rocketx",
  orca: "orca",
  meteora_dlmm: "meteora",
  meteora_damm_v2: "meteora",
  meteora_damm_v1: "meteora",
  meteora_dbc: "meteora",
  pumpswap: "pumpfun",
  pumpfun: "pumpfun",
  pancakeswap: "pancakeswap",
  byreal: "byreal",
  saber: "saber",
  sanctum: "sanctum",
  sanctum_infinity: "sanctum",
  manifest: "manifest",
  archer: "archer",
  deriverse: "deriverse",
  dooar: "dooar",
  metadao: "metadao",
  omnipair: "omnipair",
};

/** Maps perps & direct-AMM venue IDs to self-hosted PNG basenames under `/brand/sources/`. */
export const PERPS_LOGO_FILE: Readonly<Record<string, string>> = {
  pacifica: "pacifica",
  phoenix: "phoenix",
  jupiter_perps: "jupiter",
  gmtrade: "gmtrade",
  bulk: "bulk",
  bullet: "bullet",
  imperial: "imperial",
  velocity: "velocity",
  hyperliquid: "hyperliquid",
  orderly: "orderly",
  lighter: "lighter",
  aster: "aster",
  backpack: "backpack",
  lifinity: "lifinity",
  openbook: "openbook",
  saros: "saros",
};

/** Dark-mark icons sit on a light tile in dark mode so they stay legible. */
const DARK_MARKS: ReadonlySet<string> = new Set(["hashflow", "relay", "manifest"]);

export interface ProviderLogoProps {
  provider: ProviderId;
  label: string;
  size?: 20 | 22 | 32 | 40 | 48;
}

/** Self-hosted provider mark with a monochrome letter fallback. */
export function ProviderLogo({ provider, label, size = 20 }: ProviderLogoProps) {
  const sizeClass = styles[`s${size}`];
  const file = PROVIDER_LOGO_FILE[provider];
  if (file === undefined) {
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
      className={cx(styles["logo"], sizeClass, DARK_MARKS.has(file) && styles["darkMark"])}
      src={`/brand/sources/${file}.png`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  );
}

/** Self-hosted logo for a perpetuals venue with clean letter fallback. */
export function PerpsVenueLogo({
  venue,
  label,
  size = 32,
}: {
  readonly venue: string;
  readonly label: string;
  readonly size?: 20 | 22 | 32 | 40 | 48;
}) {
  const sizeClass = styles[`s${size}`];
  const file = PERPS_LOGO_FILE[venue];
  if (file === undefined) {
    return (
      <span className={cx(styles["fallback"], sizeClass)} aria-hidden="true">
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  return (
    // biome-ignore lint/performance/noImgElement: CSP forbids next/image inline styles.
    <img
      className={cx(styles["logo"], sizeClass, DARK_MARKS.has(file) && styles["darkMark"])}
      src={`/brand/sources/${file}.png`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  );
}
