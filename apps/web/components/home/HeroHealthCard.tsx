"use client";

import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { formatCompact } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapPeriod,
  type MarketHealthWire,
  shortSectorLabel,
} from "../markets/health-types";
import {
  fitTileSymbol,
  MOBILE_TREEMAP_MAX_W,
  selectHeroHealthGroups,
} from "../markets/treemap-compact";
import { isSoftTreemapTone, layoutMarketMap, type TreemapTone } from "../markets/treemap-layout";
import {
  compactMapGroups,
  getCachedGlobalHealth,
  loadGlobalHealth,
} from "./extras/MarketHealthPreviewMap";
import { HealthHoverTip, type HoveredHealthTile } from "./HealthHoverTip";
import styles from "./HeroHealthCard.module.css";
import { HeroHealthHeader } from "./HeroHealthHeader";

const DEFAULT_W = 920;
const DEFAULT_H = 290;

const TONE_FILL: Readonly<Record<TreemapTone, string | undefined>> = {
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

export interface HeroHealthCardProps {
  readonly initialHealth?: MarketHealthWire | null;
}

/** Wide interactive Market Health heatmap with graduated bullish/bearish shades and category tabs. */
export function HeroHealthCard({ initialHealth }: HeroHealthCardProps) {
  const [health, setHealth] = useState<MarketHealthWire | null>(() =>
    initialHealth !== undefined ? initialHealth : getCachedGlobalHealth(),
  );
  const [segment, setSegment] = useState<string>("all");
  const [period, setPeriod] = useState<HealthMapPeriod>("24h");
  const mapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: DEFAULT_W, h: DEFAULT_H });
  const [hovered, setHovered] = useState<HoveredHealthTile | null>(null);

  useEffect(() => {
    if (initialHealth !== undefined) return;
    let active = true;
    void loadGlobalHealth().then((data) => {
      if (active && data !== null) setHealth(data);
    });
    return () => {
      active = false;
    };
  }, [initialHealth]);

  useEffect(() => {
    const el = mapRef.current;
    if (!el) return;
    const apply = (wRaw: number, hRaw: number) => {
      if (wRaw <= 0 || hRaw <= 0) return;
      const w = Math.max(240, Math.round(wRaw));
      const h = Math.max(180, Math.round(hRaw));
      setBox((prev) => (Math.abs(prev.w - w) < 4 && Math.abs(prev.h - h) < 4 ? prev : { w, h }));
    };
    if (el.clientWidth > 0 && el.clientHeight > 0) apply(el.clientWidth, el.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr) apply(cr.width, cr.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const segmentTabs = useMemo(() => {
    const sorted = [...(health?.mapGroups ?? [])]
      .filter((g) => g.tokens.length > 0)
      .sort((a, b) => b.marketCapUsd - a.marketCapUsd);
    return [
      { id: "all", label: "All" },
      ...sorted.map((g) => ({ id: g.id, label: shortSectorLabel(g.id, g.name) })),
    ];
  }, [health]);

  const activeSegment = segmentTabs.some((t) => t.id === segment) ? segment : "all";
  const singleCategory = activeSegment !== "all";
  const isCompact = box.w < MOBILE_TREEMAP_MAX_W;

  const layout = useMemo(
    () =>
      layoutMarketMap(
        selectHeroHealthGroups(health?.mapGroups ?? [], activeSegment, isCompact, compactMapGroups),
        {
          width: box.w,
          height: box.h,
          metric: "marketCap",
          changeWindow: period,
          groupHeaderH: singleCategory ? 0 : 18,
          groupGap: singleCategory ? 0 : 5,
          tileGap: 1.5,
        },
      ),
    [health, activeSegment, isCompact, singleCategory, period, box.w, box.h],
  );

  const tiles = useMemo(
    () =>
      layout.flatMap((g) => {
        const sector = shortSectorLabel(g.group.id, g.group.name);
        return g.tiles.map((tile) => ({ tile, sector, groupId: g.group.id }));
      }),
    [layout],
  );

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * box.w;
    const y = ((event.clientY - rect.top) / rect.height) * box.h;
    const hit =
      tiles.find(
        ({ tile }) =>
          x >= tile.x && x <= tile.x + tile.width && y >= tile.y && y <= tile.y + tile.height,
      ) ?? null;
    setHovered(hit ? { tile: hit.tile, sector: hit.sector, cursorX: x, cursorY: y } : null);
  };

  return (
    <section
      className={styles["card"]}
      aria-label="Market health heatmap"
      onMouseLeave={() => setHovered(null)}
    >
      <HeroHealthHeader
        segmentTabs={segmentTabs}
        activeSegment={activeSegment}
        period={period}
        onSelectSegment={(id) => {
          setSegment(id);
          setHovered(null);
        }}
        onSelectPeriod={setPeriod}
      />

      <div ref={mapRef} className={styles["mapWrap"]}>
        {tiles.length === 0 ? (
          <div className={styles["skeleton"]} aria-hidden="true" />
        ) : (
          <svg
            className={cx(styles["mapSvg"], hovered !== null && styles["hasHover"])}
            viewBox={`0 0 ${box.w} ${box.h}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={`Live market health heatmap colored by ${period} performance`}
            onPointerMove={handlePointerMove}
            onPointerLeave={() => setHovered(null)}
          >
            <defs>
              {layout.map((g, gi) => (
                <clipPath key={`g-${g.group.id}`} id={`hhc-g-${gi}`}>
                  <rect x={g.x} y={g.y} width={Math.max(0, g.width)} height={g.headerHeight + 2} />
                </clipPath>
              ))}
              {tiles.map(({ tile }, i) => (
                <clipPath key={tile.token.id} id={`hhc-t-${i}`}>
                  <rect
                    x={tile.x + 1}
                    y={tile.y + 1}
                    width={Math.max(0, tile.width - 2)}
                    height={Math.max(0, tile.height - 2)}
                  />
                </clipPath>
              ))}
            </defs>
            {layout.map((g, gi) =>
              g.headerHeight > 0 && g.width >= 44 ? (
                <text
                  key={`lbl-${g.group.id}`}
                  x={g.x + 2}
                  y={g.y + 12}
                  clipPath={`url(#hhc-g-${gi})`}
                  className={styles["groupLabel"]}
                >
                  {shortSectorLabel(g.group.id, g.group.name)}
                </text>
              ) : null,
            )}
            {tiles.map((entry, i) => {
              const { tile, groupId } = entry;
              const cxPos = tile.x + tile.width / 2;
              const cyPos = tile.y + tile.height / 2;
              const pctText = formatSignedPct(tile.changePct);
              const regularSym =
                tile.width >= Math.max(30, tile.token.symbol.length * 6.8 + 8) && tile.height >= 22;
              const symLabel = regularSym
                ? tile.token.symbol
                : fitTileSymbol(tile.token.symbol, tile.width, tile.height);
              const showSym = symLabel !== null;
              const compactSym = !regularSym;
              const showPct =
                regularSym &&
                tile.width >= Math.max(46, pctText.length * 6 + 8) &&
                tile.height >= 38;
              const large =
                tile.width >= Math.max(84, tile.token.symbol.length * 8.4 + 14) &&
                tile.height >= 54;
              const showMcap = large && tile.height >= 72 && tile.token.marketCapUsd !== null;
              const isActive = hovered?.tile.token.id === tile.token.id;
              const soft = isSoftTreemapTone(tile.tone);
              const lightInk = tile.tone !== "flat" && !soft;
              const href =
                tile.token.tradeHref ??
                `/explore?tab=markets&submarket=${encodeURIComponent(groupId)}`;
              return (
                <a key={tile.token.id} href={href} className={styles["tileGroup"]}>
                  <rect
                    x={tile.x}
                    y={tile.y}
                    width={tile.width}
                    height={tile.height}
                    rx={3}
                    className={cx(
                      styles["tileRect"],
                      TONE_FILL[tile.tone],
                      isActive && styles["tileActive"],
                    )}
                  />
                  {showSym ? (
                    <g clipPath={`url(#hhc-t-${i})`}>
                      <text
                        x={cxPos}
                        y={showMcap ? cyPos - 11 : showPct ? cyPos - 5 : cyPos}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={cx(
                          large ? styles["symLg"] : compactSym ? styles["symXs"] : styles["symSm"],
                          lightInk && styles["tileInkLight"],
                          soft && styles["tileInkSoft"],
                        )}
                      >
                        {symLabel}
                      </text>
                      {showPct ? (
                        <text
                          x={cxPos}
                          y={showMcap ? cyPos + 3 : cyPos + (large ? 9.5 : 8)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={cx(
                            styles["tilePct"],
                            lightInk && styles["tilePctLight"],
                            soft && styles["tilePctSoft"],
                          )}
                        >
                          {pctText}
                        </text>
                      ) : null}
                      {showMcap ? (
                        <text
                          x={cxPos}
                          y={cyPos + 16}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={cx(
                            styles["tileSub"],
                            lightInk && styles["tileSubLight"],
                            soft && styles["tilePctSoft"],
                          )}
                        >
                          {formatCompact(tile.token.marketCapUsd)}
                        </text>
                      ) : null}
                    </g>
                  ) : null}
                </a>
              );
            })}
            {hovered !== null ? (
              <HealthHoverTip hovered={hovered} boxW={box.w} boxH={box.h} />
            ) : null}
          </svg>
        )}
      </div>
    </section>
  );
}
