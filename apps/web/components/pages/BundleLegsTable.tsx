"use client";

import { DASH, formatAmount } from "@upb/core/format";
import type { EnrichedToken } from "../../lib/market/catalog";
import { providerProfile } from "../../lib/providers/catalog";
import { txUrl } from "../../lib/ui/links";
import { Badge } from "../ui/Badge";
import { TokenLogo } from "../ui/TokenLogo";
import { type BundleLegPhase, type BundleLegState, formatUsdcLeg } from "./bundle-math";
import styles from "./pages.module.css";

function legStatusBadge(leg: BundleLegState): {
  readonly label: string;
  readonly tone: "neutral" | "positive" | "negative" | "warn";
} {
  const map: Record<
    BundleLegPhase,
    { label: string; tone: "neutral" | "positive" | "negative" | "warn" }
  > = {
    idle: { label: "Pending", tone: "neutral" },
    quoting: { label: "Quoting…", tone: "neutral" },
    quoted: { label: "Ready", tone: "positive" },
    building: { label: "Building…", tone: "warn" },
    signing: { label: "Signing…", tone: "warn" },
    submitting: { label: "Submitting…", tone: "warn" },
    submitted: { label: "Submitted", tone: "positive" },
    error: { label: "Error", tone: "negative" },
  };
  return map[leg.phase];
}

export interface BundleLegsTableProps {
  readonly tokens: readonly EnrichedToken[];
  readonly legs: readonly BundleLegState[];
}

/** Per-token quote & live checkout progress table inside BundleBuyCard. */
export function BundleLegsTable({ tokens, legs }: BundleLegsTableProps) {
  return (
    <div className={styles["tableWrap"]}>
      <table className={styles["table"]}>
        <thead>
          <tr>
            <th scope="col">Token</th>
            <th scope="col" className={styles["num"]}>
              Split
            </th>
            <th scope="col" className={styles["num"]}>
              Quoted receive
            </th>
            <th scope="col" className={styles["num"]}>
              Guaranteed min
            </th>
            <th scope="col">Provider</th>
            <th scope="col" className={styles["num"]}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {legs.map((leg, idx) => {
            const token = tokens[idx];
            const badge = legStatusBadge(leg);
            const explorer = leg.signature !== null ? txUrl(leg.signature) : null;
            return (
              <tr key={leg.mint}>
                <td>
                  <span className={styles["bundleLegToken"]}>
                    <TokenLogo
                      url={token?.logoUrl ?? null}
                      mint={leg.mint}
                      symbol={leg.symbol}
                      size={20}
                    />
                    <span className={styles["bundleTokenSym"]}>{leg.symbol}</span>
                  </span>
                </td>
                <td className={styles["num"]}>{formatUsdcLeg(leg.sellRaw)}</td>
                <td className={styles["num"]}>
                  {leg.expectedOutRaw !== null
                    ? `${formatAmount(leg.expectedOutRaw, leg.decimals)} ${leg.symbol}`
                    : DASH}
                </td>
                <td className={styles["num"]}>
                  {leg.minOutRaw !== null
                    ? `${formatAmount(leg.minOutRaw, leg.decimals)} ${leg.symbol}`
                    : DASH}
                </td>
                <td>
                  {leg.provider !== null
                    ? (providerProfile(leg.provider)?.name ?? leg.provider)
                    : DASH}
                </td>
                <td className={styles["num"]}>
                  <span className={styles["bundleStatusCell"]}>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                    {explorer !== null ? (
                      <a
                        href={explorer}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles["bundleTxLink"]}
                      >
                        Solscan ↗
                      </a>
                    ) : leg.error !== null ? (
                      <span className={styles["bundleLegErr"]} title={leg.error}>
                        {leg.error}
                      </span>
                    ) : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
