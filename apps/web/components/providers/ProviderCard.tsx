import type { ProviderView } from "@upb/core/contract/meta";
import Link from "next/link";
import { type ProviderProfile, providerPath } from "../../lib/providers/catalog";
import { cx } from "../../lib/ui/cx";
import { ProviderLogo } from "../ui/ProviderLogo";
import { type ProviderDeliveryMetrics, reliabilityOf } from "./delivery-reliability";
import styles from "./providers.module.css";

type StatusTone = "up" | "warn" | "muted";

function statusOf(view: ProviderView | undefined): { text: string; tone: StatusTone } | null {
  if (view === undefined) return null;
  if (view.enabled) return { text: "Live", tone: "up" };
  return { text: "Offline", tone: "muted" };
}

const STATUS_CLASS: Readonly<Record<StatusTone, string>> = {
  up: "statusUp",
  warn: "statusWarn",
  muted: "statusMuted",
};

/** Single spot liquidity provider card with live status and Verified Fill Reliability. */
export function ProviderCard({
  profile,
  view,
  delivery = null,
}: {
  readonly profile: ProviderProfile;
  readonly view: ProviderView | undefined;
  readonly delivery?: ProviderDeliveryMetrics | null;
}) {
  const status = statusOf(view);
  const rel = reliabilityOf(delivery);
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
      <span className={styles["reliabilityStrip"]}>
        <span className={styles["reliabilityLabel"]}>Verified Fill Reliability</span>
        {rel.hasFills ? (
          <span className={styles["reliabilityStats"]}>
            <span className={styles["reliabilityStat"]}>{rel.beatRateLabel} beat</span>
            <span
              className={cx(
                styles["reliabilityStat"],
                rel.medianTone === "positive" && styles["reliabilityPos"],
                rel.medianTone === "negative" && styles["reliabilityNeg"],
              )}
            >
              {rel.medianLabel}
            </span>
            <span className={styles["reliabilityMuted"]}>{rel.fillsLabel}</span>
          </span>
        ) : (
          <span className={styles["reliabilityMuted"]}>
            {rel.fillsLabel} · {rel.beatRateLabel}
          </span>
        )}
      </span>
      <span className={styles["cardFoot"]}>
        <span>{profile.kindLabel}</span>
        <span className={styles["go"]} aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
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

/** Column header row for `/providers` list tables, matching `TokenList` index & column labels. */
export function ProviderListHeader({
  venueLabel = "Provider",
  showReliability = false,
}: {
  readonly venueLabel?: string;
  readonly showReliability?: boolean;
}) {
  return (
    <div
      className={cx(
        styles["listRow"],
        showReliability && styles["listRowReliability"],
        styles["listHead"],
      )}
    >
      <span className={styles["listRank"]}>#</span>
      <span>{venueLabel}</span>
      <span className={styles["listSummaryHead"]}>Overview</span>
      {showReliability ? (
        <span className={styles["listRelHead"]}>Verified Fill Reliability</span>
      ) : null}
      <span className={styles["listRightHead"]}>Status</span>
    </div>
  );
}

/** Compact single-row spot liquidity provider entry for the `/providers` list view. */
export function ProviderListRow({
  profile,
  view,
  delivery = null,
  rank,
}: {
  readonly profile: ProviderProfile;
  readonly view: ProviderView | undefined;
  readonly delivery?: ProviderDeliveryMetrics | null;
  readonly rank: number;
}) {
  const status = statusOf(view);
  const rel = reliabilityOf(delivery);
  return (
    <Link
      href={providerPath(profile.id)}
      className={cx(styles["listRow"], styles["listRowReliability"])}
    >
      <span className={styles["listRank"]}>{rank}</span>
      <span className={styles["listIdentity"]}>
        <ProviderLogo provider={profile.id} label={profile.name} size={32} />
        <span className={styles["listNameBlock"]}>
          <span className={styles["listName"]}>{profile.name}</span>
          <span className={styles["listKind"]}>{profile.kindLabel}</span>
        </span>
      </span>
      <span className={styles["listSummary"]}>{profile.summary}</span>
      <span className={styles["listRel"]}>
        {rel.hasFills ? (
          <>
            <span className={styles["reliabilityStat"]}>{rel.beatRateLabel}</span>
            <span
              className={cx(
                styles["reliabilityStat"],
                rel.medianTone === "positive" && styles["reliabilityPos"],
                rel.medianTone === "negative" && styles["reliabilityNeg"],
              )}
            >
              {rel.medianLabel}
            </span>
            <span className={styles["reliabilityMuted"]}>{rel.fillsLabel}</span>
          </>
        ) : (
          <span className={styles["reliabilityMuted"]}>No fills yet</span>
        )}
      </span>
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
