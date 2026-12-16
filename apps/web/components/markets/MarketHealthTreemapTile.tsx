"use client";

import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import type { HealthMapMetric, HealthMapToken } from "./health-types";
import styles from "./MarketHealthTerminal.module.css";
import { fitTileSymbol } from "./treemap-compact";
import { isSoftTreemapTone, type TreemapTileLayout, type TreemapTone } from "./treemap-layout";

const TONE_CLASS: Readonly<Record<TreemapTone, string | undefined>> = {
  up4: styles["tileUp4"],
  up3: styles["tileUp3"],
  up2: styles["tileUp2"],
  up1: styles["tileUp1"],
  flat: styles["tileFlat"],
  down1: styles["tileDown1"],
  down2: styles["tileDown2"],
  down3: styles["tileDown3"],
  down4: styles["tileDown4"],
};

const SYM_CLASS = {
  lg: styles["tileSymLg"],
  md: styles["tileSymMd"],
  sm: styles["tileSymSm"],
  none: undefined,
} as const;

export interface MarketHealthTileVisualProps {
  readonly tile: TreemapTileLayout<HealthMapToken>;
  readonly pctText: string;
  readonly metric: HealthMapMetric;
  readonly clipId: string;
}

/** Pure-SVG treemap tile rectangle + clipped adaptive typography for MarketHealthTreemap. */
export function MarketHealthTileVisual({
  tile,
  pctText,
  metric,
  clipId,
}: MarketHealthTileVisualProps) {
  const cxPos = tile.x + tile.width / 2;
  const cyPos = tile.y + tile.height / 2;
  const symLabel =
    tile.labelTier !== "none"
      ? tile.token.symbol
      : fitTileSymbol(tile.token.symbol, tile.width, tile.height);
  const symClass = tile.labelTier !== "none" ? SYM_CLASS[tile.labelTier] : styles["tileSymXs"];
  const showPct = tile.labelTier === "lg" || tile.labelTier === "md";
  const subVal = metric === "volume" ? tile.token.volume24hUsd : tile.token.marketCapUsd;
  const showSub = tile.labelTier === "lg" && tile.height >= 76 && subVal !== null;
  const soft = isSoftTreemapTone(tile.tone);
  const lightInk = tile.tone !== "flat" && !soft;
  return (
    <>
      <title>{`${tile.token.symbol} · ${tile.token.name} · ${formatUsd(tile.token.priceUsd)} (${pctText})`}</title>
      <rect
        x={tile.x}
        y={tile.y}
        width={tile.width}
        height={tile.height}
        rx={2.5}
        className={cx(styles["mapTileRect"], TONE_CLASS[tile.tone])}
      />
      {symLabel !== null ? (
        <g clipPath={`url(#${clipId})`}>
          <text
            x={cxPos}
            y={showSub ? cyPos - 12 : showPct ? cyPos - 4 : cyPos}
            textAnchor="middle"
            dominantBaseline="central"
            className={cx(
              symClass,
              lightInk && styles["tileInkLight"],
              soft && styles["tileInkSoft"],
            )}
          >
            {symLabel}
          </text>
          {showPct ? (
            <text
              x={cxPos}
              y={showSub ? cyPos + 4 : cyPos + (tile.labelTier === "lg" ? 13 : 10)}
              textAnchor="middle"
              dominantBaseline="central"
              className={cx(
                tile.labelTier === "lg" ? styles["tilePctLg"] : styles["tilePctMd"],
                lightInk && styles["tilePctLight"],
                soft && styles["tilePctSoft"],
              )}
            >
              {pctText}
            </text>
          ) : null}
          {showSub ? (
            <text
              x={cxPos}
              y={cyPos + 19}
              textAnchor="middle"
              dominantBaseline="central"
              className={cx(
                styles["tileSubLg"],
                lightInk && styles["tileSubLight"],
                soft && styles["tilePctSoft"],
              )}
            >
              {formatCompact(subVal)}
            </text>
          ) : null}
        </g>
      ) : null}
    </>
  );
}
