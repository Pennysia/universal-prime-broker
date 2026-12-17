"use client";

import { useEffect, useState } from "react";
import { cx } from "../../../lib/ui/cx";
import {
  formatSignedPct,
  type HealthMapGroup,
  type HealthSectorRow,
  isHealthWire,
  type MarketHealthWire,
  shortSectorLabel,
} from "../../markets/health-types";
import { layoutMarketMap, type TreemapTone } from "../../markets/treemap-layout";
import styles from "../MarketHealthPreview.module.css";

const CACHE_MS = 60_000;
const MAP_W = 640;
const MAP_H = 248;

let cachedHealth: { readonly data: MarketHealthWire; readonly fetchedAt: number } | null = null;
let healthInFlight: Promise<MarketHealthWire | null> | null = null;

/** Returns the cached global health payload if fresh, otherwise null. */
export function getCachedGlobalHealth(): MarketHealthWire | null {
  if (cachedHealth === null || Date.now() - cachedHealth.fetchedAt >= CACHE_MS) return null;
  return cachedHealth.data;
}

/** Fetches `/api/v1/market/health?scope=global` with 60s in-memory caching and deduplication. */
export function loadGlobalHealth(): Promise<MarketHealthWire | null> {
  const fresh = getCachedGlobalHealth();
  if (fresh !== null) return Promise.resolve(fresh);
  if (healthInFlight !== null) return healthInFlight;
  healthInFlight = fetch("/api/v1/market/health?scope=global", {
    headers: { accept: "application/json" },
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body: unknown = await res.json();
      if (!isHealthWire(body)) return null;
      cachedHealth = { data: body, fetchedAt: Date.now() };
      return body;
    })
    .catch(() => null)
    .finally(() => {
      healthInFlight = null;
    });
  return healthInFlight;
}

/** React hook loading `/api/v1/market/health?scope=global` with automatic retry on transient failure. */
export function useGlobalHealth(initialHealth?: MarketHealthWire | null): MarketHealthWire | null {
  const [health, setHealth] = useState<MarketHealthWire | null>(() =>
    initialHealth !== undefined ? initialHealth : getCachedGlobalHealth(),
  );

  useEffect(() => {
    if (initialHealth !== undefined) {
      setHealth(initialHealth);
      return;
    }
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    const run = () => {
      void loadGlobalHealth().then((next) => {
        if (!active) return;
        if (next !== null) {
          setHealth(next);
          return;
        }
        if (attempts < 3) {
          attempts += 1;
          retryTimer = setTimeout(run, attempts * 2_000);
        }
      });
    };
    run();
    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
    };
  }, [initialHealth]);

  return health;
}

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

/** Curates top 5 sectors and their 6 largest tokens so the compact treemap stays legible. */
export function compactMapGroups(groups: readonly HealthMapGroup[]): readonly HealthMapGroup[] {
  return [...groups]
    .sort((a, b) => b.marketCapUsd - a.marketCapUsd)
    .slice(0, 5)
    .map((g) => ({
      ...g,
      tokens: [...g.tokens]
        .sort((a, b) => (b.marketCapUsd ?? -1) - (a.marketCapUsd ?? -1))
        .slice(0, 6),
    }))
    .filter((g) => g.tokens.length > 0);
}

/** Selects the 5 highest-magnitude active sectors for the compact signal rail. */
export function topPreviewSectors(sectors: readonly HealthSectorRow[]): readonly HealthSectorRow[] {
  const scored = sectors.filter((s) => s.change24hPct !== null && Number.isFinite(s.change24hPct));
  if (scored.length === 0) return sectors.slice(0, 5);
  return [...scored]
    .sort((a, b) => Math.abs(b.change24hPct ?? 0) - Math.abs(a.change24hPct ?? 0))
    .slice(0, 5);
}

/** Pure-SVG compact squarified treemap preview for the homepage Market Health card. */
export function MarketHealthPreviewMap({ groups }: { readonly groups: readonly HealthMapGroup[] }) {
  const layout = layoutMarketMap(compactMapGroups(groups), {
    width: MAP_W,
    height: MAP_H,
    metric: "marketCap",
    changeWindow: "24h",
    groupHeaderH: 17,
    groupGap: 5,
    tileGap: 1.5,
  });

  if (layout.length === 0) {
    return <div className={styles["mapSkeleton"]} />;
  }

  return (
    <svg
      className={styles["mapSvg"]}
      viewBox={`0 0 ${MAP_W} ${MAP_H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Live market map preview colored by 24-hour performance"
    >
      <defs>
        {layout.map((g) => (
          <clipPath key={`clip-${g.group.id}`} id={`mhp-clip-${g.group.id}`}>
            <rect x={g.x} y={g.y} width={Math.max(0, g.width)} height={g.headerHeight + 2} />
          </clipPath>
        ))}
      </defs>

      {layout.map((g) => (
        <g key={g.group.id}>
          {g.headerHeight > 0 && g.width >= 44 ? (
            <text
              x={g.x + 2}
              y={g.y + 11.5}
              clipPath={`url(#mhp-clip-${g.group.id})`}
              className={styles["groupLabel"]}
            >
              {shortSectorLabel(g.group.id, g.group.name)}
            </text>
          ) : null}

          {g.tiles.map((tile) => {
            const cxPos = tile.x + tile.width / 2;
            const cyPos = tile.y + tile.height / 2;
            const showPct = tile.width >= 58 && tile.height >= 34;
            const showSym = tile.width >= 32 && tile.height >= 18;
            const large = tile.width >= 104 && tile.height >= 54;
            return (
              <g key={tile.token.id}>
                <rect
                  x={tile.x}
                  y={tile.y}
                  width={tile.width}
                  height={tile.height}
                  rx={1.5}
                  className={cx(styles["tileRect"], TONE_FILL[tile.tone])}
                />
                {showSym ? (
                  <text
                    x={cxPos}
                    y={showPct ? cyPos - 3.5 : cyPos}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={cx(
                      large ? styles["symLg"] : styles["symSm"],
                      tile.tone !== "flat" && styles["tileInkLight"],
                    )}
                  >
                    {tile.token.symbol}
                  </text>
                ) : null}
                {showPct ? (
                  <text
                    x={cxPos}
                    y={cyPos + (large ? 11 : 9)}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className={cx(
                      styles["tilePct"],
                      tile.tone !== "flat" && styles["tilePctLight"],
                    )}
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
  );
}
