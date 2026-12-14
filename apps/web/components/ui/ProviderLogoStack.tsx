import type { ProviderId } from "@upb/core/model/offer";
import { PROVIDER_PROFILES } from "../../lib/providers/catalog";
import { PROVIDER_LOGO_FILE, ProviderLogo } from "./ProviderLogo";
import styles from "./ProviderLogoStack.module.css";

const PROFILE_NAME = new Map<ProviderId, string>(PROVIDER_PROFILES.map((p) => [p.id, p.name]));

const DEFAULT_SHOWCASE: readonly ProviderId[] = ["jupiter", "raydium", "orca", "meteora_dlmm"];

export interface ProviderLogoStackProps {
  /** Enabled spot provider IDs from `/api/v1/meta`; falls back to top keyless venues before load. */
  readonly providers?: readonly ProviderId[] | null;
  readonly maxShown?: number;
}

/** Overlapping row of distinct active provider logos + remaining count for token list tables. */
export function ProviderLogoStack({ providers, maxShown = 4 }: ProviderLogoStackProps) {
  const source = providers && providers.length > 0 ? providers : DEFAULT_SHOWCASE;
  const shown: ProviderId[] = [];
  const seenBrands = new Set<string>();

  for (const id of source) {
    if (shown.length >= maxShown) break;
    const brand = PROVIDER_LOGO_FILE[id] ?? id;
    if (seenBrands.has(brand)) continue;
    seenBrands.add(brand);
    shown.push(id);
  }

  const total = source.length;
  const extra = Math.max(0, total - shown.length);
  const previewNames = source
    .slice(0, 8)
    .map((id) => PROFILE_NAME.get(id) ?? id)
    .join(", ");
  const title =
    total > 8
      ? `${total} active providers: ${previewNames}, and ${total - 8} more`
      : `${total} active providers: ${previewNames}`;

  return (
    <span className={styles["wrap"]} title={title}>
      <span className={styles["logos"]}>
        {shown.map((id) => (
          <span key={id} className={styles["item"]}>
            <ProviderLogo provider={id} label={PROFILE_NAME.get(id) ?? id} size={20} />
          </span>
        ))}
      </span>
      {extra > 0 ? <span className={styles["more"]}>+{extra}</span> : null}
    </span>
  );
}
