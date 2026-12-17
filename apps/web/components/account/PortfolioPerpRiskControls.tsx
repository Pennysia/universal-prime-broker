"use client";

import { useState } from "react";
import { cx } from "../../lib/ui/cx";
import styles from "./Account.module.css";
import { computeLiqDistance, PARTIAL_CLOSE_PCTS, PERP_EDIT_TPSL_VENUES } from "./perp-risk-math";
import { formatUsdDecimal, type PerpsAccountPositionWire } from "./perps-account-api";

/** Pure-SVG distance-to-liquidation health bar + formatted liquidation price (zero inline styles). */
export function LiqHealthCell({ position }: { readonly position: PerpsAccountPositionWire }) {
  const info = computeLiqDistance(position);
  const fillClass =
    info?.tone === "danger"
      ? styles["liqFillDanger"]
      : info?.tone === "warn"
        ? styles["liqFillWarn"]
        : styles["liqFillSafe"];
  return (
    <div className={styles["liqCell"]}>
      <span>{formatUsdDecimal(position.liquidationPriceUsd)}</span>
      {info !== null ? (
        <div className={styles["liqBarWrap"]} title={`${info.distancePctText} from liquidation`}>
          <svg
            className={styles["liqSvg"]}
            viewBox="0 0 100 5"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${info.distancePctText} liquidation buffer`}
          >
            <rect x={0} y={0} width={100} height={5} rx={2} className={styles["liqTrack"]} />
            <rect x={0} y={0} width={info.barWidth} height={5} rx={2} className={fillClass} />
          </svg>
          <span className={cx(styles["liqPct"], fillClass)}>{info.distancePctText}</span>
        </div>
      ) : null}
    </div>
  );
}

/** Inline 25/50/75/100% partial close chips + inline Edit TP/SL controls for an open position. */
export function PerpRowRiskControls({
  position,
  canSign,
  busy,
  onPartialClose,
  onSaveTpsl,
}: {
  readonly position: PerpsAccountPositionWire;
  readonly canSign: boolean;
  readonly busy: boolean;
  readonly onPartialClose: (pos: PerpsAccountPositionWire, ratioBps: number) => void;
  readonly onSaveTpsl?: (pos: PerpsAccountPositionWire, tpUsd: string, slUsd: string) => void;
}) {
  const [tpslOpen, setTpslOpen] = useState(false);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const supportsTpsl = PERP_EDIT_TPSL_VENUES.has(position.venue) && onSaveTpsl !== undefined;

  return (
    <div className={styles["riskControls"]}>
      <div className={styles["partialRow"]}>
        {PARTIAL_CLOSE_PCTS.map((p) => (
          <button
            key={p.bps}
            type="button"
            className={styles["partialBtn"]}
            disabled={!canSign || busy}
            title={`Close ${p.label} of ${position.symbol}-PERP`}
            onClick={() => onPartialClose(position, p.bps)}
          >
            {p.label}
          </button>
        ))}
        {supportsTpsl ? (
          <button
            type="button"
            className={cx(styles["partialBtn"], tpslOpen && styles["partialBtnOn"])}
            disabled={!canSign || busy}
            aria-expanded={tpslOpen}
            onClick={() => setTpslOpen((prev) => !prev)}
          >
            TP/SL
          </button>
        ) : null}
      </div>

      {tpslOpen && supportsTpsl ? (
        <div className={styles["tpslInline"]}>
          <input
            type="text"
            inputMode="decimal"
            aria-label="Take profit USD"
            placeholder="TP $"
            disabled={busy}
            className={styles["tpslMiniInput"]}
            value={tp}
            onChange={(e) => {
              const v = e.target.value.replace(/[^0-9.]/g, "").slice(0, 12);
              if (v === "" || /^\d*\.?\d*$/.test(v)) setTp(v);
            }}
          />
          <input
            type="text"
            inputMode="decimal"
            aria-label="Stop loss USD"
            placeholder="SL $"
            disabled={busy}
            className={styles["tpslMiniInput"]}
            value={sl}
            onChange={(e) => {
              const v = e.target.value.replace(/[^0-9.]/g, "").slice(0, 12);
              if (v === "" || /^\d*\.?\d*$/.test(v)) setSl(v);
            }}
          />
          <button
            type="button"
            className={styles["partialBtnOn"]}
            disabled={busy || (tp.trim() === "" && sl.trim() === "")}
            onClick={() => {
              onSaveTpsl(position, tp, sl);
              setTpslOpen(false);
            }}
          >
            Save
          </button>
        </div>
      ) : null}
    </div>
  );
}
