"use client";

import type { ProviderId } from "@upb/core/model/offer";
import type { ReactNode } from "react";
import type { EnrichedToken } from "../../lib/market/catalog";
import { CellHoverPopover } from "./CellHoverPopover";
import {
  ChangePopover,
  MarketCapPopover,
  PricePopover,
  VolumePopover,
} from "./TokenMetricPopovers";
import {
  BuyFlowPopover,
  HoldersPopover,
  LiquidityPopover,
  ProvidersPopover,
} from "./TokenOnchainPopovers";
import { AgePopover, ScorePopover } from "./TokenScorePopovers";

export type TokenMetricKind =
  | "score"
  | "price"
  | "change"
  | "mcap"
  | "volume"
  | "buyFlow"
  | "liquidity"
  | "age"
  | "holders"
  | "providers";

const CELL_META: Readonly<
  Record<
    TokenMetricKind,
    { readonly title: string; readonly align: "left" | "center" | "right"; readonly wide?: boolean }
  >
> = {
  score: { title: "Pennysia score", align: "left" },
  price: { title: "Price details", align: "left" },
  change: { title: "Price change", align: "center" },
  mcap: { title: "Market cap", align: "center" },
  volume: { title: "24h volume", align: "center" },
  buyFlow: { title: "Buy flow", align: "center" },
  liquidity: { title: "Liquidity", align: "right" },
  age: { title: "Pool age", align: "right" },
  holders: { title: "Holders", align: "right" },
  providers: { title: "Eligible providers", align: "right", wide: true },
};

export interface TokenMetricCellProps {
  readonly metric: TokenMetricKind;
  readonly token: EnrichedToken;
  readonly href: string;
  readonly activeProviders?: readonly ProviderId[] | null;
  readonly children: ReactNode;
}

/** Shared table-cell hover wrapper rendering the right interactive breakdown popover per column. */
export function TokenMetricCell({
  metric,
  token,
  href,
  activeProviders = null,
  children,
}: TokenMetricCellProps) {
  const cfg = CELL_META[metric];
  const renderContent = () => {
    switch (metric) {
      case "score":
        return <ScorePopover token={token} />;
      case "price":
        return <PricePopover token={token} />;
      case "change":
        return <ChangePopover token={token} />;
      case "mcap":
        return <MarketCapPopover token={token} />;
      case "volume":
        return <VolumePopover token={token} />;
      case "buyFlow":
        return <BuyFlowPopover token={token} />;
      case "liquidity":
        return <LiquidityPopover token={token} />;
      case "age":
        return <AgePopover token={token} />;
      case "holders":
        return <HoldersPopover token={token} />;
      case "providers":
        return <ProvidersPopover token={token} activeProviders={activeProviders} />;
    }
  };

  return (
    <CellHoverPopover
      href={href}
      align={cfg.align}
      wide={cfg.wide === true}
      label={`${cfg.title} for ${token.symbol}`}
      renderContent={renderContent}
    >
      {children}
    </CellHoverPopover>
  );
}
