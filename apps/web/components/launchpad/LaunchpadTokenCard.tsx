"use client";

/**
 * Individual safety-gated launchpad token card for the `/new-tokens` sniper feed.
 */
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { poolUrl, shortAddress, tokenUrl } from "../../lib/ui/links";
import { formatDecimalUsd, formatTop10Pct } from "../markets/markets-model";
import { SafetyGateBadge } from "../markets/SafetyGateBadge";
import type { LaunchpadToken } from "../markets/types";
import { Badge } from "../ui/Badge";
import { ExternalLink } from "../ui/ExternalLink";
import styles from "./Launchpad.module.css";
import { formatEventKindLabel } from "./launchpad-model";
import type { LaunchpadEventKind } from "./launchpad-types";

const PROGRAM_LABEL: Readonly<Record<"spl-token" | "token-2022" | "unknown", string>> = {
  "spl-token": "SPL Token",
  "token-2022": "Token-2022",
  unknown: "Program unknown",
};

export interface LaunchpadTokenCardProps {
  readonly token: LaunchpadToken;
  readonly eventKind?: LaunchpadEventKind;
  readonly expandGate?: boolean;
  readonly onInspect: (token: LaunchpadToken) => void;
}

export function LaunchpadTokenCard({
  token,
  eventKind,
  expandGate = false,
  onInspect,
}: LaunchpadTokenCardProps) {
  return (
    <li className={cx(styles["tokenCard"], eventKind !== undefined && styles["tokenCardLive"])}>
      <div className={styles["tokenCardHead"]}>
        <div className={styles["tokenId"]}>
          <div className={styles["tokenTitleRow"]}>
            <span className={styles["tokenSymbol"]}>{token.symbol}</span>
            {eventKind !== undefined ? (
              <Badge tone="positive">{formatEventKindLabel(eventKind)}</Badge>
            ) : null}
            {token.dex !== null ? <Badge tone="neutral">{token.dex}</Badge> : null}
            <Badge tone="neutral">{PROGRAM_LABEL[token.program]}</Badge>
          </div>
          <span className={styles["tokenName"]}>{token.name}</span>
          <span className={cx(styles["mono"], styles["muted"])}>{shortAddress(token.mint)}</span>
        </div>
      </div>

      <SafetyGateBadge token={token} defaultExpanded={expandGate} />

      <dl className={styles["tokenMetrics"]}>
        <div className={styles["tokenMetric"]}>
          <dt>Price</dt>
          <dd>{formatDecimalUsd(token.priceUsd)}</dd>
        </div>
        <div className={styles["tokenMetric"]}>
          <dt>Liquidity</dt>
          <dd>{formatCompact(token.liquidityUsd)}</dd>
        </div>
        <div className={styles["tokenMetric"]}>
          <dt>24h Volume</dt>
          <dd>{formatCompact(token.volume24hUsd)}</dd>
        </div>
      </dl>

      {token.gates.reasons.length > 0 ? (
        <ul className={styles["reasonsList"]} aria-label="Safety gate reasons">
          {token.gates.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}

      <div className={styles["tokenFooter"]}>
        <button type="button" className={styles["inspectBtn"]} onClick={() => onInspect(token)}>
          Inspect &amp; $100 quote
        </button>
        <div className={styles["linkRow"]}>
          <span className={styles["muted"]}>Top-10: {formatTop10Pct(token.top10HoldersPct)}</span>
          <ExternalLink href={tokenUrl(token.mint)} title="Inspect token mint on Solscan">
            Solscan ↗
          </ExternalLink>
          <ExternalLink
            href={poolUrl(token.poolAddress)}
            title="Inspect liquidity pool on GeckoTerminal"
          >
            GeckoTerminal ↗
          </ExternalLink>
        </div>
      </div>
    </li>
  );
}
