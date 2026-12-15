"use client";

import { DASH } from "@upb/core/format";
import { formatCompact } from "../../lib/market/catalog";
import {
  type RugCheckRiskWire,
  type TokenFundamentalsWire,
  useTokenFundamentals,
} from "./fundamentals-client";
import styles from "./TokenFundamentals.module.css";

export interface SecurityBountyCardProps {
  readonly tokenKey: string;
  readonly symbol: string;
  readonly name: string;
  readonly initialFundamentals?: TokenFundamentalsWire | null;
}

function formatWholeUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return DASH;
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function riskPillClass(level: RugCheckRiskWire["level"]): string {
  if (level === "danger") return styles["pillDanger"] ?? "";
  if (level === "warn") return styles["pillWarn"] ?? "";
  return styles["pill"] ?? "";
}

/**
 * Third-party security ratings card mounted in the `Security` tab:
 * - Immunefi official public bug bounty program (max bounty, severity tiers, direct link)
 * - RugCheck Solana SPL risk summary (normalized score, LP lock %, flagged risks)
 */
export function SecurityBountyCard({
  tokenKey,
  symbol,
  name,
  initialFundamentals,
}: SecurityBountyCardProps) {
  const { data, loading } = useTokenFundamentals(tokenKey, initialFundamentals);
  const immunefi = data?.security.immunefi ?? null;
  const rugcheck = data?.security.rugcheck ?? null;

  if (loading && data === null) {
    return (
      <section className={styles["card"]} aria-busy="true">
        <p className={styles["sub"]}>Checking Immunefi bug bounty &amp; RugCheck audit feeds…</p>
      </section>
    );
  }

  if (immunefi === null && rugcheck === null) return null;

  return (
    <div className={styles["stack"]}>
      {immunefi !== null ? (
        <section className={styles["card"]} aria-labelledby="sec-immunefi-heading">
          <div className={styles["cardHead"]}>
            <div className={styles["titleGroup"]}>
              <h3 id="sec-immunefi-heading" className={styles["title"]}>
                Immunefi · {immunefi.project}
              </h3>
              <span className={immunefi.isPaused ? styles["pillWarn"] : styles["pillLive"]}>
                {immunefi.isPaused ? "Paused" : "Active bounty"}
              </span>
            </div>
            {immunefi.assetsCount > 0 ? (
              <span className={styles["pill"]}>{immunefi.assetsCount} assets in scope</span>
            ) : null}
          </div>

          <div className={styles["bountyHero"]}>
            <span className={styles["bountyLabel"]}>Maximum Bug Bounty</span>
            <span className={styles["bountyValue"]}>{formatWholeUsd(immunefi.maxBountyUsd)}</span>
          </div>

          {immunefi.rewards.length > 0 ? (
            <div className={styles["tableWrap"]}>
              <table className={styles["table"]}>
                <thead>
                  <tr>
                    <th scope="col">Severity</th>
                    <th scope="col">Scope</th>
                    <th scope="col" className={styles["num"]}>
                      Payout
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {immunefi.rewards.map((tier) => {
                    const payout =
                      tier.maxRewardUsd !== null
                        ? `Up to ${formatWholeUsd(tier.maxRewardUsd)}`
                        : formatWholeUsd(tier.fixedRewardUsd);
                    return (
                      <tr
                        key={`${tier.severity}-${tier.assetType ?? "all"}-${tier.maxRewardUsd ?? tier.fixedRewardUsd ?? 0}`}
                      >
                        <td>{tier.severity.charAt(0).toUpperCase() + tier.severity.slice(1)}</td>
                        <td>{tier.assetType?.replaceAll("_", " ") ?? "Smart contract"}</td>
                        <td className={styles["num"]}>{payout}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          <a
            href={immunefi.url}
            target="_blank"
            rel="noopener noreferrer"
            className={styles["bountyLink"]}
          >
            Bug Bounty Details ↗
          </a>

          <p className={styles["note"]}>
            Project security data (bug bounties and third-party risk scans) for {name} ({symbol}) is
            sourced from Immunefi and RugCheck and is not endorsed by Pennysia. Review contract
            risks independently before signing.
          </p>
        </section>
      ) : null}

      {rugcheck !== null ? (
        <section className={styles["card"]} aria-labelledby="sec-rugcheck-heading">
          <div className={styles["cardHead"]}>
            <div className={styles["titleGroup"]}>
              <h3 id="sec-rugcheck-heading" className={styles["title"]}>
                RugCheck SPL scan
              </h3>
              {rugcheck.scoreNormalised !== null ? (
                <span
                  className={
                    rugcheck.scoreNormalised <= 25
                      ? styles["pillLive"]
                      : rugcheck.scoreNormalised <= 60
                        ? styles["pillWarn"]
                        : styles["pillDanger"]
                  }
                >
                  Risk score {rugcheck.scoreNormalised}/100
                </span>
              ) : null}
            </div>
            {rugcheck.lpLockedPct !== null ? (
              <span className={styles["pill"]}>LP locked {rugcheck.lpLockedPct.toFixed(1)}%</span>
            ) : null}
          </div>

          {rugcheck.risks.length === 0 ? (
            <p className={styles["sub"]}>
              No SPL token risk flags reported by RugCheck for {symbol}.
              {rugcheck.score !== null ? ` Raw score: ${formatCompact(rugcheck.score)}.` : ""}
            </p>
          ) : (
            <ul className={styles["riskList"]}>
              {rugcheck.risks.map((risk) => (
                <li key={`${risk.name}-${risk.level}`} className={styles["riskRow"]}>
                  <div className={styles["riskBody"]}>
                    <span className={styles["riskName"]}>{risk.name}</span>
                    {risk.description !== null ? (
                      <span className={styles["riskDesc"]}>{risk.description}</span>
                    ) : null}
                  </div>
                  <span className={riskPillClass(risk.level)}>{risk.level}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
