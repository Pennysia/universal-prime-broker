"use client";

import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import { formatSignedPct, type HealthMapToken } from "../markets/health-types";
import type { TreemapTileLayout } from "../markets/treemap-layout";
import styles from "./HeroHealthCard.module.css";

export interface HoveredHealthTile {
  readonly tile: TreemapTileLayout<HealthMapToken>;
  readonly sector: string;
  readonly cursorX: number;
  readonly cursorY: number;
}

const TIP_H = 88;
const PAD = 8;

/**
 * Pure-SVG `<foreignObject>` cursor-tracking hover card clamped inside the treemap bounds so it
 * stays beside the hovered tile and never overflows on desktop, tablet, or mobile.
 */
export function HealthHoverTip({
  hovered,
  boxW,
  boxH,
}: {
  readonly hovered: HoveredHealthTile;
  readonly boxW: number;
  readonly boxH: number;
}) {
  const tipW = Math.min(232, Math.max(176, boxW - PAD * 2));
  const fitsRight = hovered.cursorX + 14 + tipW <= boxW - PAD;
  const rawX = fitsRight ? hovered.cursorX + 14 : hovered.cursorX - 14 - tipW;
  const x = Math.round(Math.max(PAD, Math.min(boxW - tipW - PAD, rawX)));
  const y = Math.round(Math.max(PAD, Math.min(boxH - TIP_H - PAD, hovered.cursorY - TIP_H / 2)));
  const chg = hovered.tile.changePct ?? 0;
  const pctCls = chg > 0 ? styles["tipUp"] : chg < 0 ? styles["tipDown"] : styles["tipFlat"];

  return (
    <foreignObject x={x} y={y} width={tipW} height={TIP_H} pointerEvents="none">
      <div className={styles["tip"]} aria-live="polite">
        <div className={styles["tipHead"]}>
          <span className={styles["tipSym"]}>{hovered.tile.token.symbol}</span>
          <span className={styles["tipName"]}>{hovered.tile.token.name}</span>
          <span className={styles["tipSector"]}>{hovered.sector}</span>
        </div>
        <div className={styles["tipPriceRow"]}>
          <span className={styles["tipPrice"]}>{formatUsd(hovered.tile.token.priceUsd)}</span>
          <span className={cx(styles["tipPct"], pctCls)}>
            {formatSignedPct(hovered.tile.changePct)}
          </span>
        </div>
        <div className={styles["tipMeta"]}>
          <span>MCap {formatCompact(hovered.tile.token.marketCapUsd)}</span>
          <span aria-hidden="true">·</span>
          <span>Vol {formatCompact(hovered.tile.token.volume24hUsd)}</span>
        </div>
      </div>
    </foreignObject>
  );
}
