import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { type ProviderProfile, providerPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import styles from "./providers.module.css";

type StatusTone = "up" | "warn" | "muted";

function statusOf(view: ProviderView | undefined): { text: string; tone: StatusTone } | null {
  if (view === undefined) return null;
  if (view.enabled) return { text: "Quoting", tone: "up" };
  return { text: "Offline", tone: "muted" };
}

const STATUS_CLASS: Readonly<Record<StatusTone, string>> = {
  up: "statusUp",
  warn: "statusWarn",
  muted: "statusMuted",
};

/** Single spot liquidity provider card with live quoting status pill and detail link. */
export function ProviderCard({
  profile,
  view,
}: {
  readonly profile: ProviderProfile;
  readonly view: ProviderView | undefined;
}) {
  const status = statusOf(view);
  return (
    <Link href={providerPath(profile.id)} className={styles["card"]}>
      <span className={styles["cardHead"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={40} />
        <span className={styles["cardName"]}>{profile.name}</span>
        {status === null ? null : (
          <span className={cx(styles["status"], styles[STATUS_CLASS[status.tone]])}>
            {status.text}
          </span>
        )}
      </span>
      <span className={styles["about"]}>{profile.summary}</span>
      <span className={styles["cardFoot"]}>
        <span>{profile.kindLabel}</span>
        <span>·</span>
        <span>Guarded on-chain</span>
        <span className={styles["go"]} aria-hidden="true">
          View
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M7 17L17 7M9 7h8v8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </span>
    </Link>
  );
}

/** Compact single-row spot liquidity provider entry for the default `/providers` list view. */
export function ProviderListRow({
  profile,
  view,
}: {
  readonly profile: ProviderProfile;
  readonly view: ProviderView | undefined;
}) {
  const status = statusOf(view);
  return (
    <Link href={providerPath(profile.id)} className={styles["listRow"]}>
      <span className={styles["listIdentity"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={32} />
        <span className={styles["listNameBlock"]}>
          <span className={styles["listName"]}>{profile.name}</span>
          <span className={styles["listKind"]}>{profile.kindLabel}</span>
        </span>
      </span>
      <span className={styles["listSummary"]}>{profile.summary}</span>
      <span className={styles["listRight"]}>
        {status === null ? null : (
          <span className={cx(styles["status"], styles[STATUS_CLASS[status.tone]])}>
            {status.text}
          </span>
        )}
        <span className={styles["listChev"]} aria-hidden="true">
          ›
        </span>
      </span>
    </Link>
  );
}
