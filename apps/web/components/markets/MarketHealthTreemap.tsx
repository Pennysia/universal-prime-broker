"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapGroup,
  type HealthMapMetric,
  type HealthMapPeriod,
  type HealthMapToken,
  pctTone,
  shortSectorLabel,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";
import { layoutMarketMap, type TreemapTileLayout, type TreemapTone } from "./treemap-layout";

const MAP_W = 920;
const MAP_H = 560;
const TONE_CLASS: Readonly<Record<TreemapTone, string | undefined>> = {
  up3: styles["tileUp3"],
  up2: styles["tileUp2"],
  up1: styles["tileUp1"],
  flat: styles["tileFlat"],
  down1: styles["tileDown1"],
  down2: styles["tileDown2"],
  down3: styles["tileDown3"],
};
const SYM_CLASS = {
  lg: styles["tileSymLg"],
  md: styles["tileSymMd"],
  sm: styles["tileSymSm"],
  none: undefined,
} as const;
const PERIODS: readonly (readonly [HealthMapPeriod, string])[] = [
  ["1h", "1H"],
  ["24h", "24H"],
  ["7d", "7D"],
];
const METRICS: readonly (readonly [HealthMapMetric, string])[] = [
  ["marketCap", "Market cap"],
  ["volume", "Volume"],
];

function toneTextClass(val: number | null): string | undefined {
  const t = pctTone(val);
  return t === "up" ? styles["toneUp"] : t === "down" ? styles["toneDown"] : styles["toneFlat"];
}

function TileVisual({
  tile,
  pctText,
}: {
  readonly tile: TreemapTileLayout<HealthMapToken>;
  readonly pctText: string;
}) {
  const cxPos = tile.x + tile.width / 2;
  const cyPos = tile.y + tile.height / 2;
  const showPct = tile.labelTier === "lg" || tile.labelTier === "md";
  return (
    <>
      <title>{`${tile.token.symbol} · ${tile.token.name} · ${formatUsd(tile.token.priceUsd)} (${pctText})`}</title>
      <rect
        x={tile.x}
        y={tile.y}
        width={tile.width}
        height={tile.height}
        rx={1.5}
        className={cx(styles["mapTileRect"], TONE_CLASS[tile.tone])}
      />
      {tile.labelTier !== "none" ? (
        <text
          x={cxPos}
          y={showPct ? cyPos - 3 : cyPos}
          textAnchor="middle"
          dominantBaseline="central"
          className={cx(SYM_CLASS[tile.labelTier], tile.tone !== "flat" && styles["tileInkLight"])}
        >
          {tile.token.symbol}
        </text>
      ) : null}
      {showPct ? (
        <text
          x={cxPos}
          y={cyPos + (tile.labelTier === "lg" ? 13 : 10)}
          textAnchor="middle"
          dominantBaseline="central"
          className={cx(
            tile.labelTier === "lg" ? styles["tilePctLg"] : styles["tilePctMd"],
            tile.tone !== "flat" && styles["tilePctLight"],
          )}
        >
          {pctText}
        </text>
      ) : null}
    </>
  );
}

export interface MarketHealthTreemapProps {
  readonly groups: readonly HealthMapGroup[];
  readonly metric: HealthMapMetric;
  readonly period: HealthMapPeriod;
  readonly activeSubmarket: string | null;
  readonly activeSubmarketName: string | null;
  readonly loading: boolean;
  readonly onMetricChange: (metric: HealthMapMetric) => void;
  readonly onPeriodChange: (period: HealthMapPeriod) => void;
  readonly onSelectSubmarket: (submarketId: string) => void;
  readonly onClearSubmarket: () => void;
}

/** Center column of the Market Health Terminal: interactive pure-SVG squarified Market Map. */
export function MarketHealthTreemap(props: MarketHealthTreemapProps) {
  const { groups, metric, period, activeSubmarket, activeSubmarketName, loading } = props;
  const [hovered, setHovered] = useState<HealthMapToken | null>(null);

  const layout = useMemo(
    () =>
      layoutMarketMap(groups, {
        width: MAP_W,
        height: MAP_H,
        metric,
        changeWindow: period,
        groupHeaderH: 20,
        groupGap: 6,
        tileGap: 1.5,
      }),
    [groups, metric, period],
  );
  const readout = hovered ?? layout[0]?.tiles[0]?.token ?? null;

  return (
    <section className={cx(styles["card"], styles["mapCard"])} aria-labelledby="mh-map-h">
      <div className={styles["cardHead"]}>
        <div className={styles["mapHeaderLeft"]}>
          <h2 id="mh-map-h" className={styles["cardTitle"]}>
            Market map
          </h2>
          {activeSubmarket !== null ? (
            <button
              type="button"
              className={styles["crumbBtn"]}
              onClick={props.onClearSubmarket}
              title="Back to all sectors"
            >
              <span>
                ← {shortSectorLabel(activeSubmarket, activeSubmarketName ?? activeSubmarket)}
              </span>
              <span aria-hidden="true">×</span>
            </button>
          ) : null}
        </div>

        <div className={styles["mapControls"]}>
          <fieldset className={styles["inlineTextGroup"]} aria-label="Treemap tile sizing metric">
            {METRICS.map(([id, text]) => (
              <button
                key={id}
                type="button"
                aria-pressed={metric === id}
                className={cx(
                  styles["inlineLinkBtn"],
                  metric === id && styles["inlineLinkBtnActive"],
                )}
                onClick={() => props.onMetricChange(id)}
              >
                {text}
              </button>
            ))}
          </fieldset>
          <span className={styles["controlDivider"]} aria-hidden="true">
            ·
          </span>
          <fieldset className={styles["inlineTextGroup"]} aria-label="Treemap color change period">
            {PERIODS.map(([id, text]) => (
              <button
                key={id}
                type="button"
                aria-pressed={period === id}
                className={cx(
                  styles["inlineLinkBtn"],
                  period === id && styles["inlineLinkBtnActive"],
                )}
                onClick={() => props.onPeriodChange(id)}
              >
                {text}
              </button>
            ))}
          </fieldset>
        </div>
      </div>

      <div className={styles["mapCanvasWrap"]}>
        {layout.length === 0 ? (
          <div className={styles["mapReadout"]}>
            <span className={styles["emptyInline"]}>
              {loading
                ? "Building live market map from CoinGecko…"
                : "No priced market map data available for this filter."}
            </span>
          </div>
        ) : (
          <svg
            className={styles["mapSvg"]}
            viewBox={`0 0 ${MAP_W} ${MAP_H}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={`Interactive market map sized by ${metric === "volume" ? "24h volume" : "market cap"} and colored by ${period} performance`}
          >
            <defs>
              {layout.map((g) => (
                <clipPath key={`clip-${g.group.id}`} id={`mh-clip-${g.group.id}`}>
                  <rect x={g.x} y={g.y} width={Math.max(0, g.width)} height={g.headerHeight + 2} />
                </clipPath>
              ))}
            </defs>

            {layout.map((g) => (
              <g key={g.group.id}>
                {g.headerHeight > 0 && g.width >= 48 ? (
                  <a
                    href={`/markets?submarket=${encodeURIComponent(g.group.id)}`}
                    aria-label={`Filter by ${g.group.name} sector`}
                    onClick={(e) => {
                      e.preventDefault();
                      props.onSelectSubmarket(g.group.id);
                    }}
                  >
                    <text
                      x={g.x + 2}
                      y={g.y + 13}
                      clipPath={`url(#mh-clip-${g.group.id})`}
                      className={styles["mapGroupLabel"]}
                    >
                      {g.group.name}
                    </text>
                  </a>
                ) : null}

                {g.tiles.map((tile) => {
                  const pctText = formatSignedPct(tile.changePct);
                  const href =
                    tile.token.tradeHref ?? `/markets?asset=${encodeURIComponent(tile.token.id)}`;
                  return (
                    <a
                      key={tile.token.id}
                      href={href}
                      aria-label={`${tile.token.symbol} (${tile.token.name}) ${pctText}`}
                      className={styles["mapTileGroup"]}
                      onMouseEnter={() => setHovered(tile.token)}
                      onFocus={() => setHovered(tile.token)}
                      onClick={(e) => {
                        setHovered(tile.token);
                        if (tile.token.tradeHref === null) e.preventDefault();
                      }}
                    >
                      <TileVisual tile={tile} pctText={pctText} />
                    </a>
                  );
                })}
              </g>
            ))}
          </svg>
        )}
      </div>

      {readout !== null ? (
        <div className={styles["mapReadout"]} aria-live="polite">
          <span className={styles["readoutId"]}>
            <span className={styles["readoutSym"]}>{readout.symbol}</span>
            <span className={styles["readoutMeta"]}>
              {readout.name} · {readout.submarketName}
            </span>
          </span>
          <span className={styles["readoutNums"]}>
            <span>{formatUsd(readout.priceUsd)}</span>
            <span className={toneTextClass(readout.change1hPct)}>
              1H {formatSignedPct(readout.change1hPct)}
            </span>
            <span className={toneTextClass(readout.change24hPct)}>
              24H {formatSignedPct(readout.change24hPct)}
            </span>
            <span className={toneTextClass(readout.change7dPct)}>
              7D {formatSignedPct(readout.change7dPct)}
            </span>
            <span>MCap {formatCompact(readout.marketCapUsd)}</span>
            <span>Vol {formatCompact(readout.volume24hUsd)}</span>
            {readout.tradeHref !== null ? (
              <Link href={readout.tradeHref} className={styles["readoutTradeLink"]}>
                Trade →
              </Link>
            ) : null}
          </span>
        </div>
      ) : null}
    </section>
  );
}
