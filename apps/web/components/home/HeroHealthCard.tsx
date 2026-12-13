"use client";

import Link from "next/link";
import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { formatCompact, formatUsd } from "../../lib/market/catalog";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapToken,
  type MarketHealthWire,
  shortSectorLabel,
} from "../markets/health-types";
import {
  layoutMarketMap,
  type TreemapTileLayout,
  type TreemapTone,
} from "../markets/treemap-layout";
import {
  compactMapGroups,
  getCachedGlobalHealth,
  loadGlobalHealth,
} from "./extras/MarketHealthPreviewMap";
import styles from "./HeroHealthCard.module.css";

const DEFAULT_W = 920;
const DEFAULT_H = 290;

const TONE_FILL: Readonly<Record<TreemapTone, string | undefined>> = {
  up3: styles["tileUp3"],
  up2: styles["tileUp2"],
  up1: styles["tileUp1"],
  flat: styles["tileFlat"],
  down1: styles["tileDown1"],
  down2: styles["tileDown2"],
  down3: styles["tileDown3"],
};

interface HoveredTile {
  readonly tile: TreemapTileLayout<HealthMapToken>;
  readonly sector: string;
}

export interface HeroHealthCardProps {
  readonly initialHealth?: MarketHealthWire | null;
}

/** Wide interactive live Market Health treemap rendered beneath HeroSpotlight's slide switcher. */
export function HeroHealthCard({ initialHealth }: HeroHealthCardProps) {
  const [health, setHealth] = useState<MarketHealthWire | null>(() =>
    initialHealth !== undefined ? initialHealth : getCachedGlobalHealth(),
  );
  const mapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: DEFAULT_W, h: DEFAULT_H });
  const [hovered, setHovered] = useState<HoveredTile | null>(null);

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

  const layout = useMemo(
    () =>
      layoutMarketMap(compactMapGroups(health?.mapGroups ?? []), {
        width: box.w,
        height: box.h,
        metric: "marketCap",
        changeWindow: "24h",
        groupHeaderH: 18,
        groupGap: 5,
        tileGap: 1.5,
      }),
    [health, box.w, box.h],
  );

  const tiles = useMemo(
    () =>
      layout.flatMap((g) => {
        const sector = shortSectorLabel(g.group.id, g.group.name);
        return g.tiles.map((tile) => ({ tile, sector }));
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
    setHovered((prev) => (prev?.tile.token.id === hit?.tile.token.id ? prev : hit));
  };

  const tipOnLeft = hovered !== null && hovered.tile.x + hovered.tile.width / 2 > box.w / 2;

  return (
    <Link
      href="/markets"
      className={styles["card"]}
      prefetch={false}
      onMouseLeave={() => setHovered(null)}
    >
      <span className={styles["head"]}>
        <svg
          className={styles["headIcon"]}
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12h4l3-7 4 14 3-7h4" />
        </svg>
        <span className={styles["title"]}>Market health</span>
        <span className={styles["chev"]} aria-hidden="true">
          ›
        </span>
      </span>

      <div ref={mapRef} className={styles["mapWrap"]}>
        {tiles.length === 0 ? (
          <div className={styles["skeleton"]} aria-hidden="true" />
        ) : (
          <svg
            className={cx(styles["mapSvg"], hovered !== null && styles["hasHover"])}
            viewBox={`0 0 ${box.w} ${box.h}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Live market health treemap colored by 24-hour performance"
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
              const { tile } = entry;
              const cxPos = tile.x + tile.width / 2;
              const cyPos = tile.y + tile.height / 2;
              const pctText = formatSignedPct(tile.changePct);
              const showSym =
                tile.width >= Math.max(30, tile.token.symbol.length * 6.8 + 8) && tile.height >= 22;
              const showPct =
                showSym && tile.width >= Math.max(46, pctText.length * 6 + 8) && tile.height >= 38;
              const large =
                tile.width >= Math.max(84, tile.token.symbol.length * 8.4 + 14) &&
                tile.height >= 52;
              const isActive = hovered?.tile.token.id === tile.token.id;
              return (
                <g key={tile.token.id} className={styles["tileGroup"]}>
                  <rect
                    x={tile.x}
                    y={tile.y}
                    width={tile.width}
                    height={tile.height}
                    rx={2}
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
                        y={showPct ? cyPos - 5 : cyPos}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={cx(
                          large ? styles["symLg"] : styles["symSm"],
                          tile.tone !== "flat" && styles["tileInkLight"],
                        )}
                      >
                        {tile.token.symbol}
                      </text>
                      {showPct ? (
                        <text
                          x={cxPos}
                          y={cyPos + (large ? 9.5 : 8)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={cx(
                            styles["tilePct"],
                            tile.tone !== "flat" && styles["tilePctLight"],
                          )}
                        >
                          {pctText}
                        </text>
                      ) : null}
                    </g>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}

        {hovered !== null ? (
          <div
            className={cx(styles["tip"], tipOnLeft ? styles["tipLeft"] : styles["tipRight"])}
            aria-live="polite"
          >
            <div className={styles["tipHead"]}>
              <span className={styles["tipSym"]}>{hovered.tile.token.symbol}</span>
              <span className={styles["tipName"]}>{hovered.tile.token.name}</span>
              <span className={styles["tipSector"]}>{hovered.sector}</span>
            </div>
            <div className={styles["tipPriceRow"]}>
              <span className={styles["tipPrice"]}>{formatUsd(hovered.tile.token.priceUsd)}</span>
              <span
                className={cx(
                  styles["tipPct"],
                  (hovered.tile.changePct ?? 0) > 0
                    ? styles["tipUp"]
                    : (hovered.tile.changePct ?? 0) < 0
                      ? styles["tipDown"]
                      : styles["tipFlat"],
                )}
              >
                {formatSignedPct(hovered.tile.changePct)}
              </span>
            </div>
            <div className={styles["tipMeta"]}>
              <span>MCap {formatCompact(hovered.tile.token.marketCapUsd)}</span>
              <span aria-hidden="true">·</span>
              <span>Vol {formatCompact(hovered.tile.token.volume24hUsd)}</span>
            </div>
          </div>
        ) : null}
      </div>
    </Link>
  );
}
