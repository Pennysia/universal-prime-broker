import Link from "next/link";
import type { EnrichedToken } from "../../../lib/market/catalog";
import { TokenLogo } from "../../ui/TokenLogo";
import { ChangeBadge } from "../../visuals/Change";
import styles from "./Extras.module.css";

export interface SectorDefinition {
  readonly id: "core-l1" | "stablecoins" | "defi" | "liquid-staking" | "memecoins";
  readonly label: string;
  readonly href: string;
  readonly symbols: readonly string[];
}

export const MARKET_SECTORS: readonly SectorDefinition[] = [
  {
    id: "core-l1",
    label: "Core L1",
    href: "/explore?cat=token",
    symbols: ["SOL"],
  },
  {
    id: "stablecoins",
    label: "Stablecoins",
    href: "/explore?cat=stable",
    symbols: ["USDC", "USDT"],
  },
  {
    id: "defi",
    label: "DeFi",
    href: "/explore?cat=token",
    symbols: ["JUP", "RAY", "JTO", "PYTH"],
  },
  {
    id: "liquid-staking",
    label: "Liquid Staking",
    href: "/explore?cat=lst",
    symbols: ["mSOL"],
  },
  {
    id: "memecoins",
    label: "Memecoins",
    href: "/explore?cat=meme",
    symbols: ["BONK", "WIF"],
  },
];

export interface SectorIndexSummary extends SectorDefinition {
  readonly members: readonly EnrichedToken[];
  readonly change24hPct: number | null;
  readonly pricedCount: number;
}

const isFiniteNum = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * Computes equal-weighted 24h performance for each Solana market sector from enriched tokens.
 * Missing or non-finite changes are omitted; sectors with zero priced tokens return null.
 */
export function computeSectorIndices(
  tokens: readonly EnrichedToken[],
): readonly SectorIndexSummary[] {
  const bySymbol = new Map<string, EnrichedToken>();
  for (const token of tokens) {
    bySymbol.set(token.symbol.toUpperCase(), token);
  }

  return MARKET_SECTORS.map((sector) => {
    const members: EnrichedToken[] = [];
    for (const sym of sector.symbols) {
      const match = bySymbol.get(sym.toUpperCase());
      if (match !== undefined) members.push(match);
    }

    let sum = 0;
    let pricedCount = 0;
    for (const member of members) {
      if (!isFiniteNum(member.change24hPct)) continue;
      sum += member.change24hPct;
      pricedCount += 1;
    }

    return {
      ...sector,
      members,
      change24hPct: pricedCount > 0 ? sum / pricedCount : null,
      pricedCount,
    };
  });
}

export interface SectorIndexStripProps {
  readonly tokens: readonly EnrichedToken[];
}

/** Horizontal strip of equal-weighted Solana market sector indices with category deep links. */
export function SectorIndexStrip({ tokens }: SectorIndexStripProps) {
  const sectors = computeSectorIndices(tokens);

  return (
    <section className={styles["sectorSection"]} aria-labelledby="sector-index-heading">
      <div className={styles["sectorHeader"]}>
        <h2 id="sector-index-heading" className={styles["sectorHeading"]}>
          Solana Sectors
        </h2>
        <p className={styles["sectorNote"]}>
          Equal-weighted 24h performance across reviewed tokens
        </p>
      </div>

      <ul className={styles["sectorList"]}>
        {sectors.map((sector) => (
          <li key={sector.id} className={styles["sectorItem"]}>
            <Link href={sector.href} className={styles["sectorPill"]} prefetch={false}>
              <div className={styles["sectorTop"]}>
                <span className={styles["sectorName"]}>{sector.label}</span>
                <span className={styles["logoStack"]} aria-hidden="true">
                  {sector.members.slice(0, 3).map((member) => (
                    <span key={member.mint} className={styles["logoSlot"]}>
                      <TokenLogo
                        url={member.logoUrl}
                        mint={member.mint}
                        symbol={member.symbol}
                        size={18}
                      />
                    </span>
                  ))}
                </span>
              </div>

              <div className={styles["sectorMeta"]}>
                <span className={styles["sectorSymbols"]}>{sector.symbols.join(" · ")}</span>
                <ChangeBadge value={sector.change24hPct} variant="pill" period="24h" />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
