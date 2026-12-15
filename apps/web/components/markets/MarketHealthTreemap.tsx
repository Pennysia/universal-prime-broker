"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapGroup,
  type HealthMapMetric,
  type HealthMapPeriod,
  type HealthMapToken,
  type HealthSectorRow,
  pctTone,
} from "./health-types";
import styles from "./MarketHealthTerminal.module.css";
import { MarketHealthTreemapHeader } from "./MarketHealthTreemapHeader";
import {
  isSoftTreemapTone,
  layoutMarketMap,
  type TreemapTileLayout,
  type TreemapTone,
} from "./treemap-layout";

const MAP_W = 920;
const MAP_H = 560;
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

const toneTextClass = (val: number | null) => {
  const t = pctTone(val);
  return t === "up" ? styles["toneUp"] : t === "down" ? styles["toneDown"] : styles["toneFlat"];
};

function TileVisual({
  tile,
  pctText,
  metric,
}: {
  readonly tile: TreemapTileLayout<HealthMapToken>;
  readonly pctText: string;
  readonly metric: HealthMapMetric;
}) {
  const cxPos = tile.x + tile.width / 2;
  const cyPos = tile.y + tile.height / 2;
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
      {tile.labelTier !== "none" ? (
        <text
          x={cxPos}
          y={showSub ? cyPos - 12 : showPct ? cyPos - 4 : cyPos}
          textAnchor="middle"
          dominantBaseline="central"
          className={cx(
            SYM_CLASS[tile.labelTier],
            lightInk && styles["tileInkLight"],
            soft && styles["tileInkSoft"],
          )}
        >
          {tile.token.symbol}
        </text>
      ) : null}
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
    </>
  );
}

export interface MarketHealthTreemapProps {
  readonly groups: readonly HealthMapGroup[];
  readonly sectors?: readonly HealthSectorRow[];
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

/** Center column of the Market Health Terminal: interactive graduated-shade categorized Market Map. */
export function MarketHealthTreemap(props: MarketHealthTreemapProps) {
  const { groups, metric, period, activeSubmarket, loading } = props;
  const [hovered, setHovered] = useState<HealthMapToken | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: MAP_W, h: MAP_H });
  const singleCategory = activeSubmarket !== null && groups.length === 1;

  useEffect(() => {
    const el = wrapRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const [w, h] = [Math.round(r.width), Math.round(r.height)];
      if (w >= 260 && h >= 260) {
        setBox((p) => (Math.abs(p.w - w) < 2 && Math.abs(p.h - h) < 2 ? p : { w, h }));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => {
    const filtered =
      activeSubmarket === null ? groups.filter((g) => g.id !== "stablecoins") : groups;
    const target = filtered.length > 0 ? filtered : groups;
    return layoutMarketMap(target, {
      width: box.w,
      height: box.h,
      metric,
      changeWindow: period,
      groupHeaderH: singleCategory ? 0 : 22,
      groupGap: singleCategory ? 0 : 8,
      tileGap: 2,
    });
  }, [groups, activeSubmarket, box.w, box.h, metric, period, singleCategory]);
  const visibleHovered =
    hovered !== null && layout.some((g) => g.tiles.some((t) => t.token.id === hovered.id))
      ? hovered
      : null;
  const readout = visibleHovered ?? layout[0]?.tiles[0]?.token ?? null;
  const mapLabel = `Interactive market map sized by ${metric === "volume" ? "24h volume" : "market cap"} and colored by ${period} performance`;

  return (
    <section className={cx(styles["card"], styles["mapCard"])} aria-labelledby="mh-map-h">
      <MarketHealthTreemapHeader {...props} />

      <div ref={wrapRef} className={styles["mapCanvasWrap"]}>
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
            viewBox={`0 0 ${box.w} ${box.h}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={mapLabel}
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
                    href={`/explore?tab=markets&submarket=${encodeURIComponent(g.group.id)}`}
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
                    tile.token.tradeHref ??
                    `/explore?tab=markets&asset=${encodeURIComponent(tile.token.id)}`;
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
                      <TileVisual tile={tile} pctText={pctText} metric={metric} />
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
