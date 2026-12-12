"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { cx } from "../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapGroup,
  type MarketHealthWire,
} from "../markets/health-types";
import { layoutMarketMap, type TreemapTone } from "../markets/treemap-layout";
import {
  compactMapGroups,
  getCachedGlobalHealth,
  loadGlobalHealth,
} from "./extras/MarketHealthPreviewMap";
import styles from "./HeroHealthCard.module.css";

const MAP_W = 460;
const MAP_H = 160;

const TONE_FILL: Readonly<Record<TreemapTone, string | undefined>> = {
  up3: styles["tileUp3"],
  up2: styles["tileUp2"],
  up1: styles["tileUp1"],
  flat: styles["tileFlat"],
  down1: styles["tileDown1"],
  down2: styles["tileDown2"],
  down3: styles["tileDown3"],
};

function curateHeroGroups(groups: readonly HealthMapGroup[]): readonly HealthMapGroup[] {
  return compactMapGroups(groups)
    .slice(0, 4)
    .map((g) => ({ ...g, tokens: g.tokens.slice(0, 4) }))
    .filter((g) => g.tokens.length > 0);
}

export interface HeroHealthCardProps {
  readonly initialHealth?: MarketHealthWire | null;
}

/** Borderless compact live Market Health treemap rendered above Trending in HeroSideRail. */
export function HeroHealthCard({ initialHealth }: HeroHealthCardProps) {
  const [health, setHealth] = useState<MarketHealthWire | null>(() =>
    initialHealth !== undefined ? initialHealth : getCachedGlobalHealth(),
  );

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

  const layout = useMemo(
    () =>
      layoutMarketMap(curateHeroGroups(health?.mapGroups ?? []), {
        width: MAP_W,
        height: MAP_H,
        metric: "marketCap",
        changeWindow: "24h",
        groupHeaderH: 0,
        groupGap: 3,
        tileGap: 1.5,
      }),
    [health],
  );

  const tiles = layout.flatMap((g) => g.tiles);

  return (
    <Link href="/markets" className={styles["card"]} prefetch={false}>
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

      <div className={styles["mapWrap"]}>
        {tiles.length === 0 ? (
          <div className={styles["skeleton"]} aria-hidden="true" />
        ) : (
          <svg
            className={styles["mapSvg"]}
            viewBox={`0 0 ${MAP_W} ${MAP_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Live market health treemap colored by 24-hour performance"
          >
            <defs>
              {tiles.map((tile, i) => (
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
            {tiles.map((tile, i) => {
              const cxPos = tile.x + tile.width / 2;
              const cyPos = tile.y + tile.height / 2;
              const pctText = formatSignedPct(tile.changePct);
              const showSym =
                tile.width >= Math.max(30, tile.token.symbol.length * 6.4 + 8) && tile.height >= 18;
              const showPct =
                showSym &&
                tile.width >= Math.max(46, pctText.length * 5.6 + 8) &&
                tile.height >= 30;
              const large =
                tile.width >= Math.max(76, tile.token.symbol.length * 8 + 14) && tile.height >= 42;
              return (
                <g key={tile.token.id}>
                  <rect
                    x={tile.x}
                    y={tile.y}
                    width={tile.width}
                    height={tile.height}
                    rx={2}
                    className={cx(styles["tileRect"], TONE_FILL[tile.tone])}
                  />
                  {showSym ? (
                    <g clipPath={`url(#hhc-t-${i})`}>
                      <text
                        x={cxPos}
                        y={showPct ? cyPos - 4 : cyPos}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className={large ? styles["symLg"] : styles["symSm"]}
                      >
                        {tile.token.symbol}
                      </text>
                      {showPct ? (
                        <text
                          x={cxPos}
                          y={cyPos + (large ? 9.5 : 8)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={styles["tilePct"]}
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
      </div>
    </Link>
  );
}
