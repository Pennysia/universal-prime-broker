/**
 * Wire types for Onchain Category theme pills in `/screener`.
 */
import type { ScreenedPoolWire } from "./screener-types";

export interface OnchainCategoryWire {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly volume24hUsd: number | null;
  readonly reserveUsd: number | null;
  readonly fdvUsd: number | null;
  readonly txCount24h: number | null;
  readonly volumeChange1hPct: number | null;
  readonly volumeChange24hPct: number | null;
}

export interface OnchainCategoriesApiResponse {
  readonly categoryId: string | null;
  readonly categories: readonly OnchainCategoryWire[];
  readonly pools: readonly ScreenedPoolWire[];
  readonly tierRequired: "analyst" | null;
  readonly observedAt: number;
  readonly reason: string | null;
}
