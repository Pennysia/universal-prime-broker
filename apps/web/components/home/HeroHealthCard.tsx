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

const MAP_W = 368;
const MAP_H = 112;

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

/** Compact live Market Health treemap card rendered at the top of HeroSideRail. */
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

  const breadth = health?.breadth ?? null;
  const total = breadth ? breadth.upCount + breadth.downCount + breadth.flatCount : 0;
  const upW = total > 0 && breadth ? Math.round((breadth.upCount / total) * MAP_W) : 0;
  const downW = total > 0 && breadth ? Math.round((breadth.downCount / total) * MAP_W) : 0;

  return (
    <Link href="/markets" className={styles["card"]} prefetch={false}>
      <div className={styles["head"]}>
        <span className={styles["title"]}>
          <span>Market health</span>
          <span className={styles["chev"]} aria-hidden="true">
            ›
          </span>
        </span>
        <span className={styles["breadth"]}>
          {breadth && total > 0 ? (
            <>
              <span className={styles["up"]}>{breadth.upCount} up</span>
              <span className={styles["sep"]} aria-hidden="true">
                ·
              </span>
              <span className={styles["down"]}>{breadth.downCount} down</span>
            </>
          ) : (
            <span className={styles["muted"]}>—</span>
          )}
        </span>
      </div>

      <div className={styles["mapWrap"]}>
        {layout.length === 0 ? (
          <div className={styles["skeleton"]} aria-hidden="true" />
        ) : (
          <svg
            className={styles["mapSvg"]}
            viewBox={`0 0 ${MAP_W} ${MAP_H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Live market health treemap colored by 24-hour performance"
          >
            {layout.map((g) => (
              <g key={g.group.id}>
                {g.tiles.map((tile) => {
                  const cxPos = tile.x + tile.width / 2;
                  const cyPos = tile.y + tile.height / 2;
                  const showPct = tile.width >= 44 && tile.height >= 28;
                  const showSym = tile.width >= 26 && tile.height >= 16;
                  const large = tile.width >= 76 && tile.height >= 42;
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
                        <text
                          x={cxPos}
                          y={showPct ? cyPos - 4 : cyPos}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={large ? styles["symLg"] : styles["symSm"]}
                        >
                          {tile.token.symbol}
                        </text>
                      ) : null}
                      {showPct ? (
                        <text
                          x={cxPos}
                          y={cyPos + (large ? 9 : 7.5)}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className={styles["tilePct"]}
                        >
                          {formatSignedPct(tile.changePct)}
                        </text>
                      ) : null}
                    </g>
                  );
                })}
              </g>
            ))}
          </svg>
        )}
      </div>

      <svg className={styles["breadthBar"]} viewBox={`0 0 ${MAP_W} 3`} aria-hidden="true">
        <rect x={0} y={0} width={MAP_W} height={3} rx={1.5} className={styles["barTrack"]} />
        {upW > 0 ? (
          <rect x={0} y={0} width={upW} height={3} rx={1.5} className={styles["barUp"]} />
        ) : null}
        {downW > 0 ? (
          <rect
            x={MAP_W - downW}
            y={0}
            width={downW}
            height={3}
            rx={1.5}
            className={styles["barDown"]}
          />
        ) : null}
      </svg>
    </Link>
  );
}
